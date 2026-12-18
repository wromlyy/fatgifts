import { requestIp } from '../risk/ip-guard.core';
import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { KvService } from './kv.service';
import { Errors } from './errors';

export interface RateLimitOptions {
  limit: number;
  windowSec: number;
  /** Имя бакета; по умолчанию — путь маршрута. */
  bucket?: string;
}

export const RATE_LIMIT_KEY = 'rateLimit';
export const RateLimit = (opts: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, opts);

const DEFAULT: RateLimitOptions = { limit: 60, windowSec: 60 };

/**
 * Глобальный rate-limit: одновременно по пользователю, IP и fingerprint.
 * Срабатывает любой из трёх ключей.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly kv: KvService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<Request & { userId?: string }>();
    if (req.path === '/health' || req.path.startsWith('/bot/')) return true;
    const opts =
      this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_KEY, [ctx.getHandler(), ctx.getClass()]) ?? DEFAULT;
    const bucket = opts.bucket ?? `${req.method}:${req.route?.path ?? req.path}`;
    const keys = [`ip:${requestIp(req) ?? req.ip}`];
    const fp = req.header('x-device-id');
    if (fp && /^[a-f0-9]{16,64}$/.test(fp)) keys.push(`fp:${fp}`);
    if (req.userId) keys.push(`u:${req.userId}`);
    // IP может быть общим (NAT, мобильный оператор): ему лимит в 5 раз выше.
    for (const k of keys) {
      const limit = k.startsWith('ip:') ? opts.limit * 5 : opts.limit;
      if (await this.kv.hit(`${bucket}:${k}`, limit, opts.windowSec)) throw Errors.rateLimited();
    }
    return true;
  }
}
