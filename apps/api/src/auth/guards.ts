import { CanActivate, ExecutionContext, Injectable, SetMetadata, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AppError, Errors } from '../common/errors';
import type { AuthedRequest } from './auth.middleware';
import { SettingsService } from '../settings/settings.service';

export type UserRequest = AuthedRequest & { user: User };

/**
 * Пользовательский guard: валидный JWT, пользователь существует, не забанен,
 * прошёл первичную капчу в боте, нет техработ. Пользователь кладётся в req.user.
 */
@Injectable()
export class UserGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<UserRequest>();
    if (!req.auth || req.auth.typ !== 'user') throw new AppError('UNAUTHORIZED', 'Нужна авторизация', 401);
    const user = await this.prisma.user.findUnique({ where: { id: req.auth.sub } });
    if (!user) throw new AppError('UNAUTHORIZED', 'Пользователь не найден', 401);
    if (user.status === 'BANNED' && (!user.bannedUntil || user.bannedUntil > new Date())) {
      throw Errors.banned(user.banReason ?? undefined);
    }
    const maintenance = await this.settings.get('maintenance');
    if (maintenance.enabled) throw Errors.maintenance(maintenance.message);

    const allowNoCaptcha = this.reflector.getAllAndOverride<boolean>(ALLOW_NO_CAPTCHA, [ctx.getHandler(), ctx.getClass()]);
    if (!user.captchaPassedAt && !allowNoCaptcha) throw Errors.captcha({ reason: 'ONBOARDING' });
    req.user = user;
    return true;
  }
}

export const ALLOW_NO_CAPTCHA = 'allowNoCaptcha';
/** Маршрут доступен до прохождения первичной капчи (сама капча, /me). */
export const AllowNoCaptcha = () => SetMetadata(ALLOW_NO_CAPTCHA, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<UserRequest>().user;
});

export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().ip ?? null;
});

export const DeviceHash = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().deviceHash ?? null;
});
