import { Injectable, Logger } from '@nestjs/common';
import type { User } from '@prisma/client';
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
export class IpGuardService {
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

  /** Вызывается при каждом входе в Mini App. banned=true — вход надо отклонить. */
  async onLogin(user: User, rawIp: string | null, deviceHash: string | null): Promise<{ banned: boolean }> {
    const ip = normalizeIp(rawIp);
    await this.prisma.loginEvent.create({ data: { userId: user.id, ip, deviceHash } }).catch((err) => this.logger.warn({ msg: 'loginEvent failed', error: String(err) }));
    if (user.registrationIp || !ip) return { banned: false };
    await this.prisma.user.update({ where: { id: user.id }, data: { registrationIp: ip } });

    const cfg = await this.settings.get('ipGuard');
    const since = new Date(Date.now() - Math.max(1, cfg.windowHours) * 3_600_000);
    // Только настоящая новая регистрация: старые аккаунты, впервые получившие registrationIp после обновления, не наказываем.
    if (user.createdAt < since || isPrivateIp(ip)) return { banned: false };

    const countOnIp = await this.prisma.user.count({ where: { registrationIp: ip, createdAt: { gte: since } } });
    const decision = decideIp(cfg, { ip, isAdmin: await this.isAdmin(user.telegramId), countOnIp });
    if (decision.kind !== 'BAN' && decision.kind !== 'FLAG') return { banned: false };

    if (decision.kind === 'FLAG') {
      await this.prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPICIOUS' } });
      await this.audit.event('IP_GUARD_FLAG', { ip, count: countOnIp }, { userId: user.id, severity: 'WARN' });
      await this.notify.alertAdmins(`ipguard:${ip}`, `⚠️ С одного IP ${ip} зарегистрировано ${countOnIp} аккаунтов за ${cfg.windowHours} ч. Новый аккаунт помечен как подозрительный.`).catch(() => undefined);
      return { banned: false };
    }

    const ids = [user.id];
    if (cfg.banAll) {
      const others = await this.prisma.user.findMany({ where: { registrationIp: ip, createdAt: { gte: since }, id: { not: user.id }, status: { not: 'BANNED' } }, select: { id: true, telegramId: true } });
      for (const o of others) if (!(await this.isAdmin(o.telegramId))) ids.push(o.id);
    }
    await this.banUsers(ids, 'system');
    await this.audit.event('IP_GUARD_BAN', { ip, count: countOnIp, banned: ids.length }, { userId: user.id, severity: 'WARN' });
    await this.notify.alertAdmins(`ipguard:${ip}`, `🚫 С одного IP ${ip} зарегистрировано ${countOnIp} аккаунтов за ${cfg.windowHours} ч (лимит ${cfg.maxAccountsPerIp}). Забанено: ${ids.length}.`).catch(() => undefined);
    return { banned: true };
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
