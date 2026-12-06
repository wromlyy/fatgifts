import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { loadEnv } from '../config/env';

/**
 * Key-value с TTL: кеш, rate-limit, антиповтор initData, кеш ОП.
 * С REDIS_URL — Redis (ioredis), без него — in-memory в этом процессе.
 */
interface Backend {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  setNx(key: string, value: string, ttlSec: number): Promise<boolean>;
  incr(key: string, ttlSec: number): Promise<number>;
  del(key: string): Promise<void>;
  close(): Promise<void>;
}

class MemoryBackend implements Backend {
  private readonly map = new Map<string, { v: string; exp: number }>();
  private readonly timer = setInterval(() => this.sweep(), 30_000);

  constructor() {
    this.timer.unref();
  }
  private sweep() {
    const now = Date.now();
    for (const [k, e] of this.map) if (e.exp <= now) this.map.delete(k);
  }
  private live(key: string) {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.exp <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return e;
  }
  async get(key: string) {
    return this.live(key)?.v ?? null;
  }
  async set(key: string, value: string, ttlSec: number) {
    this.map.set(key, { v: value, exp: Date.now() + ttlSec * 1000 });
  }
  async setNx(key: string, value: string, ttlSec: number) {
    if (this.live(key)) return false;
    await this.set(key, value, ttlSec);
    return true;
  }
  async incr(key: string, ttlSec: number) {
    const e = this.live(key);
    if (!e) {
      this.map.set(key, { v: '1', exp: Date.now() + ttlSec * 1000 });
      return 1;
    }
    const n = Number(e.v) + 1;
    e.v = String(n);
    return n;
  }
  async del(key: string) {
    this.map.delete(key);
  }
  async close() {
    clearInterval(this.timer);
  }
}

// Минимальный интерфейс ioredis, который используем.
interface RedisLike {
  get(k: string): Promise<string | null>;
  set(k: string, v: string, ...args: (string | number)[]): Promise<unknown>;
  incr(k: string): Promise<number>;
  expire(k: string, s: number): Promise<unknown>;
  del(k: string): Promise<unknown>;
  quit(): Promise<unknown>;
}

class RedisBackend implements Backend {
  constructor(private readonly r: RedisLike) {}
  get(key: string) {
    return this.r.get(key);
  }
  async set(key: string, value: string, ttlSec: number) {
    await this.r.set(key, value, 'EX', ttlSec);
  }
  async setNx(key: string, value: string, ttlSec: number) {
    return (await this.r.set(key, value, 'EX', ttlSec, 'NX')) === 'OK';
  }
  async incr(key: string, ttlSec: number) {
    const n = await this.r.incr(key);
    if (n === 1) await this.r.expire(key, ttlSec);
    return n;
  }
  async del(key: string) {
    await this.r.del(key);
  }
  async close() {
    await this.r.quit();
  }
}

@Injectable()
export class KvService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KvService.name);
  private backend: Backend = new MemoryBackend();
  mode: 'memory' | 'redis' = 'memory';

  async onModuleInit() {
    const url = loadEnv().REDIS_URL;
    if (!url) {
      this.logger.log({ msg: 'kv backend: in-memory (REDIS_URL not set)' });
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const IORedis = require('ioredis');
      const client = new IORedis(url, { maxRetriesPerRequest: 2, enableOfflineQueue: false, lazyConnect: true });
      await client.connect();
      this.backend = new RedisBackend(client);
      this.mode = 'redis';
      this.logger.log({ msg: 'kv backend: redis' });
    } catch (err) {
      this.logger.warn({ msg: 'redis unavailable, falling back to in-memory', error: String(err) });
    }
  }

  async onModuleDestroy() {
    await this.backend.close().catch(() => undefined);
  }

  get(key: string) {
    return this.backend.get(key);
  }
  set(key: string, value: string, ttlSec: number) {
    return this.backend.set(key, value, ttlSec);
  }
  setNx(key: string, value: string, ttlSec: number) {
    return this.backend.setNx(key, value, ttlSec);
  }
  incr(key: string, ttlSec: number) {
    return this.backend.incr(key, ttlSec);
  }
  del(key: string) {
    return this.backend.del(key);
  }

  async getJson<T>(key: string): Promise<T | null> {
    const v = await this.get(key);
    return v ? (JSON.parse(v) as T) : null;
  }
  setJson(key: string, value: unknown, ttlSec: number) {
    return this.set(key, JSON.stringify(value), ttlSec);
  }

  /** Скользящее окно фиксированной длины: true — лимит превышен. */
  async hit(key: string, limit: number, windowSec: number): Promise<boolean> {
    const bucket = Math.floor(Date.now() / 1000 / windowSec);
    const n = await this.incr(`rl:${key}:${bucket}`, windowSec + 1);
    return n > limit;
  }
}
