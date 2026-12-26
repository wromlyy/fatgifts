import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { AuditService } from '../common/audit.service';
import { NotifyService } from '../bot/notify.service';
import { loadEnv } from '../config/env';
import { IP_BAN_REASON, decideIp, isPrivateIp, normalizeIp } from './ip-guard.core';

/**
 * Журнал входов и защита от мультиаккаунтов по IP регистрации.
 * Решение принимает decideIp (ip-guard.core.ts); здесь — только чтение/запись в БД, бан и уведомления.
 */
@Injectable()
export class IpGuardService implements OnModuleDestroy {
  private readonly logger = new Logger(IpGuardService.name);
  private readonly envAdmins: string[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
  ) {
    const raw = (loadEnv() as { ADMIN_IDS?: unknown }).ADMIN_IDS;
    this.envAdmins = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? raw.split(',').map((s) => s.trim()) : [];
  }

  async isAdmin(telegramId: string): Promise<boolean> {
    if (this.envAdmins.includes(telegramId)) return true;
    return Boolean(await this.prisma.adminUser.findFirst({ where: { telegramId, enabled: true }, select: { id: true } }));
  }

  private pending: Prisma.LoginEventCreateManyInput[] = [];
  private flushTimer?: NodeJS.Timeout;

  /** Журнал входов пишется пачкой раз в секунду: при наплыве это одна запись вместо сотни. */
  private logLogin(event: Prisma.LoginEventCreateManyInput) {
    this.pending.push(event);
    this.flushTimer ??= setTimeout(() => void this.flushLogins(), 1000);
  }

  private async flushLogins() {
    this.flushTimer = undefined;
    const data = this.pending.splice(0);
    if (data.length) await this.prisma.loginEvent.createMany({ data }).catch((err) => this.logger.warn({ msg: 'loginEvent failed', count: data.length, error: String(err) }));
  }

  async onModuleDestroy() {
    clearTimeout(this.flushTimer);
    await this.flushLogins();
  }

  /** Вызывается при каждом входе в Mini App. Совпадение IP не меняет статус игрока. */
  async onLogin(user: User, rawIp: string | null, deviceHash: string | null): Promise<void> {
    const ip = normalizeIp(rawIp);
    this.logLogin({ userId: user.id, ip, deviceHash, createdAt: new Date() });
    if (!isPrivateIp(user.registrationIp) || !ip || isPrivateIp(ip)) return;
    await this.prisma.user.updateMany({ where: { id: user.id }, data: { registrationIp: ip } });

    const cfg = await this.settings.get('ipGuard');
    const since = new Date(Date.now() - Math.max(1, cfg.windowHours) * 3_600_000);
    // Только настоящая новая регистрация: старые аккаунты, впервые получившие registrationIp после обновления, не наказываем.
    if (user.createdAt < since) return;

    const countOnIp = await this.prisma.user.count({ where: { registrationIp: ip, createdAt: { gte: since } } });
    const decision = decideIp(cfg, { ip, isAdmin: await this.isAdmin(user.telegramId), countOnIp });
    if (decision.kind !== 'FLAG') return;
    await this.audit.event('IP_GUARD_FLAG', { ip, count: countOnIp }, { userId: user.id, severity: 'WARN' });
    await this.notify.alertAdmins(`ipguard:${ip}`, `⚠️ С IP ${ip} зарегистрировано ${countOnIp} аккаунтов за ${cfg.windowHours} ч. Возможна общая сеть. Проверьте входы вручную.`).catch(() => undefined);
  }

  // У ручных банов по IP та же причина. Проверяем автора и все действующие блокировки.
  async liftAutomaticBans(by: string) {
    const automatic = { kind: 'BAN', reason: IP_BAN_REASON, createdBy: 'system', liftedAt: null };
    return this.prisma.$transaction(async (tx) => {
      const where = {
        status: 'BANNED', banReason: IP_BAN_REASON,
        bans: {
          some: automatic,
          none: { kind: 'BAN', liftedAt: null, OR: [{ createdBy: { not: 'system' } }, { reason: { not: IP_BAN_REASON } }] },
        },
      };
      const users = await tx.user.findMany({ where, select: { id: true }, take: 500 });
      if (!users.length) return 0;
      const ids = users.map((u) => u.id);
      const result = await tx.user.updateMany({
        where: { ...where, id: { in: ids } },
        data: { status: 'ACTIVE', banReason: null, bannedUntil: null },
      });
      await tx.ban.updateMany({ where: { ...automatic, userId: { in: ids } }, data: { liftedAt: new Date(), liftedBy: by } });
      return result.count;
    });
  }

  async banUsers(ids: string[], by: string) {
    if (!ids.length) return 0;
    await this.prisma.$transaction([
      this.prisma.user.updateMany({ where: { id: { in: ids } }, data: { status: 'BANNED', banReason: IP_BAN_REASON } }),
      this.prisma.ban.createMany({ data: ids.map((userId) => ({ userId, kind: 'BAN', reason: IP_BAN_REASON, createdBy: by })) }),
    ]);
    return ids.length;
  }

  /** Админ: забанить всех с IP (кроме админов). */
  async banIp(ip: string, by: string) {
    const users = await this.prisma.user.findMany({ where: { registrationIp: ip, status: { not: 'BANNED' } }, select: { id: true, telegramId: true } });
    const ids: string[] = [];
    for (const u of users) if (!(await this.isAdmin(u.telegramId))) ids.push(u.id);
    return this.banUsers(ids, by);
  }

  /** Топ IP по числу аккаунтов + последние входы. q — поиск по IP, telegram id или username. */
  async overview(q?: string) {
    const query = (q ?? '').trim();
    const groups = await this.prisma.user.groupBy({
      by: ['registrationIp'],
      where: { registrationIp: query && /^[0-9a-fA-F.:]+$/.test(query) ? { contains: query } : { not: null } },
      _count: { _all: true },
      orderBy: { _count: { registrationIp: 'desc' } },
      take: 50,
    });
    const top = await Promise.all(
      groups.map(async (g) => {
        const ip = g.registrationIp!;
        const banned = await this.prisma.user.count({ where: { registrationIp: ip, status: 'BANNED' } });
        return { ip, accounts: g._count._all, banned, private: isPrivateIp(ip) };
      }),
    );
    const userFilter = query && !/^[0-9a-fA-F.:]+$/.test(query) ? { user: { OR: [{ username: { contains: query.replace(/^@/, '') } }, { telegramId: query }] } } : query ? { OR: [{ ip: { contains: query } }, { user: { telegramId: query } }] } : {};
    const recent = await this.prisma.loginEvent.findMany({ where: userFilter, orderBy: { createdAt: 'desc' }, take: 100, include: { user: { select: { id: true, telegramId: true, username: true, firstName: true, status: true } } } });
    return { top, recent, settings: await this.settings.get('ipGuard') };
  }

  async forUser(userId: string) {
    return this.prisma.loginEvent.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 });
  }
}
