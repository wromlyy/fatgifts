import { CanActivate, ExecutionContext, Injectable, SetMetadata, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can, Permission } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AppError } from '../common/errors';
import { loadEnv } from '../config/env';
import type { AuthedRequest } from '../auth/auth.middleware';

export interface AdminPrincipal {
  telegramId: string;
  role: string;
}

export type AdminRequest = AuthedRequest & { admin: AdminPrincipal };

export const PERM_KEY = 'adminPerm';
export const RequirePerm = (perm: Permission) => SetMetadata(PERM_KEY, perm);
export const CRITICAL_KEY = 'adminCritical';
/** Критичная операция: нужен заголовок X-Admin-Confirm: yes (подтверждение в диалоге админки). Пароль не нужен. */
export const Critical = () => SetMetadata(CRITICAL_KEY, true);

/** Белый список: ADMIN_IDS из env (первый — OWNER) + включённые записи AdminUser. */
export async function resolveAdmin(prisma: PrismaService, telegramId: string): Promise<AdminPrincipal | null> {
  const envIds = loadEnv().ADMIN_IDS;
  const row = await prisma.adminUser.findUnique({ where: { telegramId } });
  if (row && !row.enabled) return null;
  // Строгий белый список: записи из env действуют, только пока ID есть в ADMIN_IDS.
  if (row && row.addedBy === 'env' && !envIds.includes(telegramId)) return null;
  if (row) return { telegramId, role: row.role };
  const idx = envIds.indexOf(telegramId);
  if (idx === -1) return null;
  return { telegramId, role: idx === 0 ? 'OWNER' : 'ADMIN' };
}

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AdminRequest>();
    if (!req.auth || req.auth.typ !== 'admin') throw new AppError('UNAUTHORIZED', 'Нужен вход в админку', 401);
    // Роль перечитывается на каждый запрос: отключение админа действует сразу.
    const admin = await resolveAdmin(this.prisma, req.auth.sub);
    if (!admin) throw new AppError('UNAUTHORIZED', 'Доступ отозван', 401);
    req.admin = admin;
    const perm = this.reflector.getAllAndOverride<Permission | undefined>(PERM_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (perm && !can(admin.role, perm)) throw new AppError('FORBIDDEN', 'Недостаточно прав', 403);
    const critical = this.reflector.getAllAndOverride<boolean>(CRITICAL_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (critical) {
      if (req.header('x-admin-confirm') !== 'yes') throw new AppError('CONFIRM_REQUIRED', 'Подтвердите операцию', 403);
    }
    return true;
  }
}

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AdminRequest>().admin);
