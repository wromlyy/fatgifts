import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import { loadEnv } from '../config/env';
import { KeyedMutex } from '../common/mutex';

// Движок Prisma берёт число потоков по числу ядер. На хостинге с одним ядром поток один: запись, ждущая
// блокировку SQLite, занимает его и не даёт завершиться той, что блокировку держит, — всё встаёт на 10 с.
// Читается движком при первом подключении, поэтому задаём до создания клиента.
process.env.TOKIO_WORKER_THREADS ??= '4';

export function databaseOptions(url: string): Prisma.PrismaClientOptions {
  if (!url.startsWith('file:')) return {};
  // Prisma sets busy_timeout per connection from socket_timeout (seconds).
  // Keep DATABASE_URL unchanged for backups and the CLI, which use the file path.
  const [file, query] = url.split('?', 2);
  const params = new URLSearchParams(query);
  params.set('socket_timeout', '10');
  if (!params.has('connection_limit')) params.set('connection_limit', '4');
  return {
    datasourceUrl: file + '?' + params,
    transactionOptions: { maxWait: 10000, timeout: 15000 },
  };
}

/** Соединение для записи: ровно одно и без пересоздания в простое, иначе сбросится PRAGMA synchronous. */
function writerOptions(url: string): Prisma.PrismaClientOptions {
  const options = databaseOptions(url);
  if (!options.datasourceUrl) return options;
  const [file, query] = options.datasourceUrl.split('?', 2);
  const params = new URLSearchParams(query);
  params.set('connection_limit', '1');
  params.set('max_idle_connection_lifetime', '0');
  return { ...options, datasourceUrl: file + '?' + params };
}

const READS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']);
const WRITES = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);

/**
 * SQLite: этот клиент держит одно соединение и пишет строго по очереди (в том числе все транзакции),
 * а обычные чтения уходят в отдельный пул и записи не ждут. PostgreSQL работает одним клиентом, без очереди.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  readonly isSqlite = loadEnv().DATABASE_URL.startsWith('file:');
  /** Пул для чтения. Записи и PRAGMA через него не выполнять. */
  readonly reader: PrismaClient = this.isSqlite ? new PrismaClient(databaseOptions(loadEnv().DATABASE_URL)) : this;

  constructor() {
    super(writerOptions(loadEnv().DATABASE_URL));
    if (!this.isSqlite) return;
    this.splitReads();
    this.queueWrites();
  }

  private splitReads() {
    for (const model of Object.values(Prisma.ModelName)) {
      const name = (model[0].toLowerCase() + model.slice(1)) as 'user';
      const [writes, reads] = [this[name], this.reader[name]];
      const value = new Proxy(writes, { get: (target, op) => Reflect.get(READS.has(String(op)) ? reads : target, op) });
      Object.defineProperty(this, name, { value, configurable: true, writable: true });
    }
  }

  /**
   * Очередь в процессе вместо борьбы за блокировку файла: под наплывом записи ждут, а не падают по таймауту.
   * Запись внутри уже идущей транзакции очередь не ждёт.
   */
  private queueWrites() {
    const queue = new KeyedMutex();
    const inside = new AsyncLocalStorage<{ active: boolean }>();
    const write = <T>(fn: () => Promise<T>): Promise<T> => {
      if (inside.getStore()?.active) return fn();
      return queue.run('write', async () => {
        const scope = { active: true };
        try {
          return await inside.run(scope, fn);
        } finally {
          scope.active = false; // фоновые задачи, начатые внутри, дальше ждут очередь как все
        }
      });
    };
    this.$use((params, next) => (!params.runInTransaction && WRITES.has(params.action) ? write(() => next(params)) : next(params)));
    const transaction = this.$transaction.bind(this) as (...args: unknown[]) => Promise<unknown>;
    Object.defineProperty(this, '$transaction', { configurable: true, writable: true, value: (...args: unknown[]) => write(() => transaction(...args)) });
  }

  async onModuleInit() {
    await this.$connect();
    if (this.isSqlite) {
      const mode = await this.$queryRawUnsafe<{ journal_mode: string }[]>('PRAGMA journal_mode = WAL;');
      await this.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
      // В режиме WAL база не повреждается, а запись не ждёт fsync: на медленном диске хостинга это главный тормоз.
      await this.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
      await this.reader.$connect();
      this.logger.log({ msg: 'sqlite pragmas applied', journal_mode: mode[0]?.journal_mode });
    }
  }

  async onModuleDestroy() {
    if (this.reader !== this) await this.reader.$disconnect();
    await this.$disconnect();
  }
}
