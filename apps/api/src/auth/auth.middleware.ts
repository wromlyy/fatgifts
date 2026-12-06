import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { verifyJwt } from '../common/jwt';
import { loadEnv } from '../config/env';

export interface AuthContext {
  sub: string; // userId или telegramId админа
  typ: 'user' | 'admin';
  role?: string;
  dev?: string; // хэш устройства, с которым выдан токен
  iat?: number; // время выдачи токена (для продления сессии админки)
}

export type AuthedRequest = Request & { auth?: AuthContext; userId?: string; deviceHash?: string };

/**
 * Декодирует Bearer JWT (если есть) и кладёт контекст в req.auth. Ничего не
 * отклоняет — это делают guard'ы. Нужен до guard'ов, чтобы rate-limit
 * учитывал пользователя.
 */
@Injectable()
export class AuthContextMiddleware implements NestMiddleware {
  private readonly secret = loadEnv().JWT_SECRET ?? 'dev-only-insecure-jwt-secret-change-me-0000';

  use(req: AuthedRequest, _res: Response, next: NextFunction) {
    const header = req.header('authorization');
    if (header?.startsWith('Bearer ')) {
      const payload = verifyJwt(header.slice(7), this.secret);
      if (payload && (payload.typ === 'user' || payload.typ === 'admin')) {
        req.auth = { sub: payload.sub, typ: payload.typ, role: payload.role as string | undefined, dev: payload.dev as string | undefined, iat: payload.iat };
        if (payload.typ === 'user') req.userId = payload.sub;
      }
    }
    const dev = req.header('x-device-id');
    if (dev && /^[a-f0-9]{16,64}$/.test(dev)) req.deviceHash = dev;
    next();
  }
}

export function jwtSecret(): string {
  return loadEnv().JWT_SECRET ?? 'dev-only-insecure-jwt-secret-change-me-0000';
}
