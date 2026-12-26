import { requestIp } from '../risk/ip-guard.core';
import { Body, Controller, Delete, Get, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ROLE_PERMISSIONS } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, AdminPrincipal, AdminRequest, Critical, CurrentAdmin, RequirePerm, resolveAdmin } from './admin-auth';
import { AuditService } from '../common/audit.service';
import { KvService } from '../common/kv.service';
import { RateLimit } from '../common/rate-limit';
import { AppError, Errors } from '../common/errors';
import { signJwt } from '../common/jwt';
import { jwtSecret } from '../auth/auth.middleware';
import { validateInitData } from '../auth/telegram-init-data';
import { loadEnv } from '../config/env';
import { secureInt, sha256 } from '../common/crypto';
import { TelegramService } from '../telegram/telegram.service';
import { PaymentsService } from '../payments/payments.service';
import { ReferralsService } from '../game/referrals.service';
import { FingerprintService } from '../risk/fingerprint.service';
import { CollectiblesService } from '../game/collectibles.service';
import { addDays, parseJson, startOfUtcDay, startOfUtcWeek } from '../common/util';

const LoginBody = z.object({ telegramId: z.string().regex(/^\d{3,20}$/) });
/**
 * Сессия админки живёт 30 дней и продлевается при каждом заходе: подтверждение (код от бота или вход
 * из Telegram) нужно один раз на устройстве. Доступ всё равно перепроверяется на каждый запрос —
 * удаление из белого списка действует сразу.
 */
const ADMIN_SESSION_SEC = 30 * 86_400;
const ADMIN_RENEW_AFTER_SEC = 86_400;
const adminToken = (admin: AdminPrincipal) => signJwt({ sub: admin.telegramId, typ: 'admin', role: admin.role }, jwtSecret(), ADMIN_SESSION_SEC);

const CodeBody = z.object({ ticket: z.string().min(10).max(80), code: z.string().regex(/^\d{6}$/) });

/** Вход в админку без пароля: Telegram ID из белого списка → одноразовый код от бота → JWT. */
@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: KvService,
    private readonly telegram: TelegramService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Вход из браузера без пароля: Telegram ID из белого списка → одноразовый код в личку от бота.
   * Ответ одинаковый для любого ID (нельзя перебором узнать, кто админ).
   */
  @Post('login')
  @RateLimit({ limit: 5, windowSec: 900, bucket: 'admin-login' })
  async login(@Body() body: unknown, @Req() req: AdminRequest) {
    const { telegramId } = LoginBody.parse(body);
    if (await this.kv.hit(`admin-login:${telegramId}`, 5, 900)) throw Errors.rateLimited();
    const admin = await resolveAdmin(this.prisma, telegramId);
    const ticket = sha256(`${telegramId}:${Date.now()}:${secureInt(0, 1e9)}`).slice(0, 40);
    if (!admin) {
      await this.audit.event('ADMIN_LOGIN_FAILED', { telegramId, ip: requestIp(req), reason: 'not_whitelisted' }, { severity: 'WARN' });
      return { step: 'code', ticket };
    }
    if (!this.telegram.enabled) {
      if (loadEnv().NODE_ENV === 'production') throw new AppError('BOT_DISABLED', 'Бот не настроен — вход невозможен', 503);
      return this.issue(admin, requestIp(req));
    }
    const code = String(secureInt(0, 1_000_000)).padStart(6, '0');
    await this.kv.setJson(`admin-2fa:${ticket}`, { telegramId, code: sha256(code), tries: 0 }, 300);
    const sent = await this.telegram.send(telegramId, `Код входа в админ-панель: ${code}\nДействует 5 минут. Если это не вы — просто проигнорируйте сообщение.`);
    if (!sent.ok) throw new AppError('BOT_SEND_FAILED', 'Не удалось отправить код: напишите боту /start и попробуйте снова', 503);
    return { step: 'code', ticket };
  }

  @Post('code')
  @RateLimit({ limit: 10, windowSec: 900, bucket: 'admin-code' })
  async code(@Body() body: unknown, @Req() req: AdminRequest) {
    const { ticket, code } = CodeBody.parse(body);
    const data = await this.kv.getJson<{ telegramId: string; code: string; tries: number }>(`admin-2fa:${ticket}`);
    if (!data) throw new AppError('UNAUTHORIZED', 'Код истёк, войдите заново', 401);
    if (data.code !== sha256(code)) {
      if (data.tries >= 4) await this.kv.del(`admin-2fa:${ticket}`);
      else await this.kv.setJson(`admin-2fa:${ticket}`, { ...data, tries: data.tries + 1 }, 300);
      throw new AppError('UNAUTHORIZED', 'Неверный код', 401);
    }
    await this.kv.del(`admin-2fa:${ticket}`);
    const admin = await resolveAdmin(this.prisma, data.telegramId);
    if (!admin) throw new AppError('UNAUTHORIZED', 'Доступ отозван', 401);
    return this.issue(admin, requestIp(req));
  }

  /**
   * Вход из Mini App админки (кнопка от бота по /admin): личность подтверждает
   * подпись initData Telegram, поэтому код из бота не нужен — остаётся пароль.
   */
  @Post('telegram')
  @RateLimit({ limit: 5, windowSec: 900, bucket: 'admin-login-tg' })
  async telegramLogin(@Body() body: unknown, @Req() req: AdminRequest) {
    const { initData } = z.object({ initData: z.string().min(10).max(4096), password: z.string().max(200).optional() }).parse(body);
    const token = loadEnv().BOT_TOKEN;
    if (!token) throw new AppError('BOT_DISABLED', 'Бот не настроен', 503);
    let telegramId: string;
    try {
      telegramId = String(validateInitData(initData, token, 3600).user.id);
    } catch {
      throw new AppError('UNAUTHORIZED', 'Откройте админку кнопкой из бота заново', 401);
    }
    if (await this.kv.hit(`admin-login:${telegramId}`, 5, 900)) throw Errors.rateLimited();
    const admin = await resolveAdmin(this.prisma, telegramId);
    if (!admin) {
      await this.audit.event('ADMIN_LOGIN_FAILED', { telegramId, ip: requestIp(req), via: 'mini-app' }, { severity: 'WARN' });
      throw new AppError('UNAUTHORIZED', 'Этого аккаунта нет в белом списке администраторов', 401);
    }
    return this.issue(admin, requestIp(req));
  }

  /** Проверка из Mini App до ввода пароля: этот Telegram-аккаунт — админ? */
  @Post('telegram/check')
  @RateLimit({ limit: 20, windowSec: 60, bucket: 'admin-check-tg' })
  async telegramCheck(@Body() body: unknown) {
    const { initData } = z.object({ initData: z.string().min(10).max(4096) }).parse(body);
    const token = loadEnv().BOT_TOKEN;
    if (!token) return { admin: false };
    try {
      const u = validateInitData(initData, token, 3600).user;
      const admin = await resolveAdmin(this.prisma, String(u.id));
      return admin ? { admin: true, name: u.first_name ?? u.username ?? null } : { admin: false };
    } catch {
      return { admin: false };
    }
  }

  private async issue(admin: AdminPrincipal, ip: string | null) {
    await this.prisma.adminUser.upsert({ where: { telegramId: admin.telegramId }, create: { telegramId: admin.telegramId, role: admin.role, addedBy: 'env', lastLoginAt: new Date() }, update: { lastLoginAt: new Date() } });
    await this.audit.admin(admin, 'login', null, undefined, ip);
    return { step: 'done', token: adminToken(admin), expiresInSec: ADMIN_SESSION_SEC, admin: { ...admin, permissions: ROLE_PERMISSIONS[admin.role as keyof typeof ROLE_PERMISSIONS] ?? [] } };
  }

  /** Текущий админ. Раз в сутки выдаёт продлённый токен — повторный вход не понадобится. */
  @Get('me')
  @UseGuards(AdminGuard)
  me(@CurrentAdmin() admin: AdminPrincipal, @Req() req: AdminRequest) {
    const iat = Number(req.auth?.iat ?? 0);
    const renew = !iat || Math.floor(Date.now() / 1000) - iat > ADMIN_RENEW_AFTER_SEC;
    return { ...admin, permissions: ROLE_PERMISSIONS[admin.role as keyof typeof ROLE_PERMISSIONS] ?? [], ...(renew ? { token: adminToken(admin) } : {}) };
  }
}

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminCoreController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly payments: PaymentsService,
    private readonly referrals: ReferralsService,
    private readonly fingerprint: FingerprintService,
    private readonly collectibles: CollectiblesService,
  ) {}

  // ================================================================ 1. Дашборд

  @Get('dashboard')
  @RequirePerm('dashboard.view')
  async dashboard() {
    const now = new Date();
    const d1 = addDays(now, -1), d7 = addDays(now, -7), d30 = addDays(now, -30);
    const today = startOfUtcDay(now);
    const [dau, wau, mau, newToday, newWeek, spinsToday, spinsTotal, winsToday, users, captcha, spun, bought, withdrew, wdByStatus, payersMonth] = await Promise.all([
      this.prisma.user.count({ where: { lastSeenAt: { gte: d1 } } }),
      this.prisma.user.count({ where: { lastSeenAt: { gte: d7 } } }),
      this.prisma.user.count({ where: { lastSeenAt: { gte: d30 } } }),
      this.prisma.user.count({ where: { createdAt: { gte: today } } }),
      this.prisma.user.count({ where: { createdAt: { gte: d7 } } }),
      this.prisma.spin.count({ where: { createdAt: { gte: today } } }),
      this.prisma.spin.count(),
      this.prisma.spin.count({ where: { createdAt: { gte: today }, prize: { type: { not: 'EMPTY' } } } }),
      this.prisma.user.count(),
      this.prisma.user.count({ where: { captchaPassedAt: { not: null } } }),
      this.prisma.user.count({ where: { totalSpins: { gt: 0 } } }),
      this.prisma.user.count({ where: { starsSpent: { gt: 0 } } }),
      this.prisma.user.count({ where: { withdrawals: { some: { status: { in: ['SENT', 'RECEIVED'] } } } } }),
      this.prisma.withdrawalRequest.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.payment.groupBy({ by: ['userId'], where: { status: 'PAID', paidAt: { gte: d30 } } }),
    ]);
    const [rDay, rWeek, rMonth] = await Promise.all([this.payments.summary(today), this.payments.summary(d7), this.payments.summary(d30)]);

    // Ряды за 14 дней
    const series: { day: string; users: number; spins: number; stars: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const from = addDays(today, -i), to = addDays(from, 1);
      const [u, s, p] = await Promise.all([
        this.prisma.user.count({ where: { createdAt: { gte: from, lt: to } } }),
        this.prisma.spin.count({ where: { createdAt: { gte: from, lt: to } } }),
        this.prisma.payment.aggregate({ where: { status: 'PAID', currency: 'XTR', paidAt: { gte: from, lt: to } }, _sum: { amountStars: true } }),
      ]);
      series.push({ day: from.toISOString().slice(0, 10), users: u, spins: s, stars: p._sum.amountStars ?? 0 });
    }

    // Retention по недельным когортам: доля когорты, крутившая в неделю N после регистрации.
    const cohorts = [];
    const week0 = startOfUtcWeek(now);
    for (let w = 6; w >= 1; w--) {
      const start = addDays(week0, -7 * w), end = addDays(start, 7);
      const members = await this.prisma.user.findMany({ where: { createdAt: { gte: start, lt: end } }, select: { id: true } });
      const ids = members.map((m) => m.id);
      const weeks: number[] = [];
      for (let k = 1; k <= w; k++) {
        if (!ids.length) {
          weeks.push(0);
          continue;
        }
        const active = await this.prisma.spin.groupBy({ by: ['userId'], where: { userId: { in: ids }, createdAt: { gte: addDays(start, 7 * k), lt: addDays(start, 7 * (k + 1)) } } });
        weeks.push(Math.round((active.length / ids.length) * 100));
      }
      cohorts.push({ week: start.toISOString().slice(0, 10), size: ids.length, retention: weeks });
    }

    return {
      dau, wau, mau, newToday, newWeek, spinsToday, spinsTotal,
      winRateToday: spinsToday ? Math.round((winsToday / spinsToday) * 10000) / 100 : 0,
      revenue: { day: rDay.income, week: rWeek.income, month: rMonth.income, marginMonth: rMonth.margin },
      arpu: mau ? Math.round((rMonth.income / mau) * 100) / 100 : 0,
      arppu: payersMonth.length ? Math.round((rMonth.income / payersMonth.length) * 100) / 100 : 0,
      funnel: [
        { step: 'Вход', count: users },
        { step: 'Капча', count: captcha },
        { step: 'Прокрут', count: spun },
        { step: 'Покупка', count: bought },
        { step: 'Вывод', count: withdrew },
      ],
      withdrawals: Object.fromEntries(wdByStatus.map((r) => [r.status, r._count._all])),
      topReferrers: await this.referrals.weekTop(10),
      series,
      cohorts,
    };
  }

  // ================================================================ 2. Пользователи

  private userWhere(q: Record<string, string | undefined>): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = {};
    if (q.q) {
      const s = q.q.trim().replace(/^@/, '');
      where.OR = [{ telegramId: s }, { username: { contains: s } }, { firstName: { contains: s } }, { id: s }];
    }
    if (q.status) where.status = q.status;
    if (q.payer === '1') where.starsSpent = { gt: 0 };
    if (q.riskMin) where.riskScore = { gte: Number(q.riskMin) || 0 };
    if (q.activeDays) where.lastSeenAt = { gte: addDays(new Date(), -(Number(q.activeDays) || 1)) };
    if (q.from) where.createdAt = { gte: new Date(q.from) };
    if (q.shadow === '1') where.shadowBanned = true;
    return where;
  }

  @Get('users')
  @RequirePerm('users.view')
  async users(@Query() q: Record<string, string | undefined>) {
    const page = Math.max(1, Number(q.page) || 1);
    const take = Math.min(100, Number(q.size) || 30);
    const sortField = ['createdAt', 'lastSeenAt', 'riskScore', 'totalSpins', 'starsSpent', 'coins'].includes(q.sort ?? '') ? q.sort! : 'createdAt';
    const where = this.userWhere(q);
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({ where, orderBy: { [sortField]: q.dir === 'asc' ? 'asc' : 'desc' }, skip: (page - 1) * take, take }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page, size: take };
  }

  @Get('users/export.csv')
  @RequirePerm('export')
  async exportUsers(@Query() q: Record<string, string | undefined>, @Res() res: Response, @CurrentAdmin() admin: AdminPrincipal) {
    const rows = await this.prisma.user.findMany({ where: this.userWhere(q), orderBy: { createdAt: 'desc' }, take: 100_000 });
    const cols = ['telegramId', 'username', 'firstName', 'createdAt', 'lastSeenAt', 'coins', 'spinsBalance', 'starsSpent', 'totalSpins', 'totalWins', 'streakDays', 'riskScore', 'status'] as const;
    const esc = (v: unknown) => {
      const s = v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : String(v);
      // защита от CSV-инъекций в Excel
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    await this.audit.admin(admin, 'users.export', null, { count: rows.length });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="users.csv"');
    res.send('\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n'));
  }

  @Get('users/:id')
  @RequirePerm('users.view')
  async user(@Param('id') id: string) {
    const user = await this.prisma.user.findFirst({ where: { OR: [{ id }, { telegramId: id }] } });
    if (!user) throw Errors.notFound('Пользователь');
    const loginEvents = await this.prisma.loginEvent.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20 });
    const [inventory, spins, payments, withdrawals, referrals, bans, riskEvents, links, referral] = await Promise.all([
      this.prisma.inventoryItem.findMany({ where: { userId: user.id }, include: { prize: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.spin.findMany({ where: { userId: user.id }, include: { prize: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.payment.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.withdrawalRequest.findMany({ where: { userId: user.id }, include: { prize: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.referral.findMany({ where: { referrerId: user.id }, include: { referred: { select: { telegramId: true, username: true, totalSpins: true, riskScore: true, createdAt: true } } }, orderBy: { createdAt: 'desc' }, take: 200 }),
      this.prisma.ban.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } }),
      this.prisma.riskEvent.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.fingerprint.links(user.id),
      this.prisma.referral.findUnique({ where: { referredId: user.id }, include: { referrer: { select: { telegramId: true, username: true } } } }),
    ]);
    return { user, inventory, spins, payments, withdrawals, referrals, invitedBy: referral, bans, riskEvents, links, loginEvents };
  }

  @Post('users/:id/ban')
  @RequirePerm('users.ban')
  async ban(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { reason, until, kind } = z.object({ reason: z.string().min(2).max(300), until: z.string().datetime().optional(), kind: z.enum(['BAN', 'SHADOW', 'WITHDRAW_BLOCK']).default('BAN') }).parse(body);
    const untilDate = until ? new Date(until) : null;
    const data: Prisma.UserUpdateInput =
      kind === 'BAN' ? { status: 'BANNED', banReason: reason, bannedUntil: untilDate } : kind === 'SHADOW' ? { shadowBanned: true, status: 'RESTRICTED' } : { withdrawBlocked: true };
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data }),
      this.prisma.ban.create({ data: { userId: id, kind, reason, until: untilDate, createdBy: admin.telegramId } }),
    ]);
    await this.audit.admin(admin, `users.${kind.toLowerCase()}`, id, { reason, until });
    return { ok: true };
  }

  @Post('users/:id/unban')
  @RequirePerm('users.ban')
  async unban(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { kind } = z.object({ kind: z.enum(['BAN', 'SHADOW', 'WITHDRAW_BLOCK', 'ALL']).default('ALL') }).parse(body ?? {});
    const data: Prisma.UserUpdateInput = {};
    if (kind === 'BAN' || kind === 'ALL') Object.assign(data, { status: 'ACTIVE', banReason: null, bannedUntil: null });
    if (kind === 'SHADOW' || kind === 'ALL') Object.assign(data, { shadowBanned: false, status: 'ACTIVE' });
    if (kind === 'WITHDRAW_BLOCK' || kind === 'ALL') Object.assign(data, { withdrawBlocked: false });
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data }),
      this.prisma.ban.updateMany({ where: { userId: id, liftedAt: null, ...(kind === 'ALL' ? {} : { kind }) }, data: { liftedAt: new Date(), liftedBy: admin.telegramId } }),
    ]);
    await this.audit.admin(admin, 'users.unban', id, { kind });
    return { ok: true };
  }

  @Post('users/:id/balance')
  @RequirePerm('users.balance')
  @Critical()
  async balance(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { coins, spins, reason } = z.object({ coins: z.number().int().min(-1e6).max(1e6).default(0), spins: z.number().int().min(-1e5).max(1e5).default(0), reason: z.string().min(2).max(300) }).parse(body);
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id } });
    if (u.coins + coins < 0 || u.spinsBalance + spins < 0) throw Errors.validation('Баланс не может стать отрицательным');
    const updated = await this.prisma.user.update({ where: { id }, data: { coins: { increment: coins }, spinsBalance: { increment: spins } } });
    await this.audit.admin(admin, 'users.balance', id, { coins, spins, reason });
    return updated;
  }

  /** Начисление (или списание) звёзд и прокрутов выбранным игрокам или всем сразу. */
  @Post('users/grant')
  @RequirePerm('users.balance')
  @Critical()
  async grant(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { target, ids, coins, spins, caps, premium, collectibleId, reason, filter } = z
      .object({
        target: z.enum(['SELECTED', 'ALL', 'FILTER']),
        ids: z.array(z.string().min(1).max(64)).max(10_000).default([]),
        filter: z.record(z.string()).default({}),
        coins: z.number().int().min(-1e6).max(1e6).default(0),
        spins: z.number().int().min(-1e5).max(1e5).default(0),
        caps: z.number().int().min(-1e4).max(1e4).default(0),
        premium: z.number().int().min(-1e5).max(1e5).default(0),
        collectibleId: z.string().min(1).max(40).default('caps'),
        reason: z.string().min(2).max(300),
      })
      .parse(body);
    if (!coins && !spins && !caps && !premium) throw Errors.validation('Укажите, сколько начислить');
    if (target === 'SELECTED' && !ids.length) throw Errors.validation('Не выбраны игроки');
    const scope: Prisma.UserWhereInput = target === 'SELECTED' ? { OR: [{ id: { in: ids } }, { telegramId: { in: ids } }] } : target === 'FILTER' ? this.userWhere(filter) : {};
    // Списание не уводит баланс в минус: такие игроки пропускаются.
    const where: Prisma.UserWhereInput = { AND: [scope, ...(coins < 0 ? [{ coins: { gte: -coins } }] : []), ...(spins < 0 ? [{ spinsBalance: { gte: -spins } }] : []), ...(premium < 0 ? [{ paidSpins: { gte: -premium } }] : [])] };
    let updated = 0;
    if (coins || spins || premium) {
      // spins — обычные крутки (бонусные), premium — премиум-крутки (как купленные за Stars, шанс ×N).
      const r = await this.prisma.user.updateMany({ where, data: { coins: { increment: coins }, spinsBalance: { increment: spins }, paidSpins: { increment: premium } } });
      updated = r.count;
    }
    if (caps) updated = Math.max(updated, await this.collectibles.grant(scope, collectibleId, caps));
    await this.audit.admin(admin, 'users.grant', target === 'SELECTED' ? ids.slice(0, 50).join(',') : target, { coins, spins, premium, caps, collectibleId, reason, count: updated, filter });
    return { updated };
  }

  @Post('users/:id/reset-streak')
  @RequirePerm('users.edit')
  async resetStreak(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    await this.prisma.user.update({ where: { id }, data: { streakDays: 0, lastStreakDay: null } });
    await this.audit.admin(admin, 'users.reset_streak', id);
    return { ok: true };
  }

  @Post('users/:id/notes')
  @RequirePerm('users.edit')
  async notes(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { notes } = z.object({ notes: z.string().max(5000) }).parse(body);
    await this.prisma.user.update({ where: { id }, data: { notes } });
    await this.audit.admin(admin, 'users.notes', id);
    return { ok: true };
  }

  // ================================================================ 6. Рефералы

  @Get('referrals')
  @RequirePerm('referrals.view')
  async referralsList(@Query('status') status?: string, @Query('page') page = '1') {
    const p = Math.max(1, Number(page) || 1);
    const where = status ? { status } : {};
    const [items, total, byStatus, top, suspicious] = await Promise.all([
      this.prisma.referral.findMany({ where, include: { referrer: { select: { telegramId: true, username: true } }, referred: { select: { telegramId: true, username: true, totalSpins: true, riskScore: true, lastDeviceHash: true } } }, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 50, take: 50 }),
      this.prisma.referral.count({ where }),
      this.prisma.referral.groupBy({ by: ['status'], _count: { _all: true } }),
      this.referrals.weekTop(20),
      // Подозрительные цепочки: пригласившие с ≥5 рефералов за сутки, большинство без прокрутов
      this.prisma.referral.groupBy({ by: ['referrerId'], where: { createdAt: { gte: addDays(new Date(), -1) } }, _count: { _all: true }, having: { referrerId: { _count: { gte: 5 } } } }),
    ]);
    const suspiciousUsers = await this.prisma.user.findMany({ where: { id: { in: suspicious.map((s) => s.referrerId) } }, select: { id: true, telegramId: true, username: true, riskScore: true } });
    return { items, total, byStatus: Object.fromEntries(byStatus.map((b) => [b.status, b._count._all])), top, suspicious: suspiciousUsers.map((u) => ({ ...u, count: suspicious.find((s) => s.referrerId === u.id)?._count._all ?? 0 })) };
  }

  @Post('referrals/process-holds')
  @RequirePerm('referrals.view')
  async processHolds() {
    return { processed: await this.referrals.processHolds() };
  }

  // ================================================================ 14. Логи и безопасность

  @Get('logs/admin')
  @RequirePerm('logs.view')
  adminLogs(@Query('page') page = '1', @Query('admin') adminId?: string) {
    const p = Math.max(1, Number(page) || 1);
    return this.prisma.adminLog.findMany({ where: adminId ? { adminTelegramId: adminId } : {}, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 100, take: 100 });
  }

  @Get('logs/audit')
  @RequirePerm('logs.view')
  auditLogs(@Query('type') type?: string, @Query('severity') severity?: string, @Query('page') page = '1') {
    const p = Math.max(1, Number(page) || 1);
    return this.prisma.auditEvent.findMany({ where: { ...(type ? { type } : {}), ...(severity ? { severity } : {}) }, include: { user: { select: { telegramId: true, username: true } } }, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 100, take: 100 });
  }

  @Get('logs/spins')
  @RequirePerm('logs.view')
  spinLogs(@Query('page') page = '1', @Query('prize') prizeId?: string) {
    const p = Math.max(1, Number(page) || 1);
    return this.prisma.spin.findMany({ where: prizeId ? { prizeId } : {}, include: { prize: { select: { name: true, type: true } }, user: { select: { telegramId: true, username: true } } }, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 100, take: 100 });
  }

  @Get('logs/bans')
  @RequirePerm('logs.view')
  banLogs() {
    return this.prisma.ban.findMany({ include: { user: { select: { telegramId: true, username: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  @Get('security/blacklist')
  @RequirePerm('risk.manage')
  async blacklist() {
    return parseJson<string[]>((await this.prisma.setting.findUnique({ where: { key: 'risk.blacklist' } }))?.value, []);
  }

  @Post('security/blacklist')
  @RequirePerm('risk.manage')
  async setBlacklist(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { items } = z.object({ items: z.array(z.string().max(64)).max(5000) }).parse(body);
    await this.prisma.setting.upsert({ where: { key: 'risk.blacklist' }, create: { key: 'risk.blacklist', value: JSON.stringify(items), updatedBy: admin.telegramId }, update: { value: JSON.stringify(items), updatedBy: admin.telegramId } });
    await this.audit.admin(admin, 'security.blacklist', null, { count: items.length });
    return { ok: true };
  }

  // ================================================================ 18. Капча и антифарм

  @Get('risk/queue')
  @RequirePerm('risk.manage')
  async riskQueue() {
    const users = await this.prisma.user.findMany({
      where: { OR: [{ status: 'SUSPICIOUS' }, { riskEvents: { some: { reviewed: false, decision: { not: 'CAPTCHA' } } } }] },
      orderBy: { riskScore: 'desc' },
      take: 100,
      include: { riskEvents: { where: { reviewed: false }, orderBy: { createdAt: 'desc' }, take: 3 } },
    });
    return users;
  }

  @Post('risk/:userId/decide')
  @RequirePerm('risk.manage')
  async decide(@Param('userId') userId: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { action, reason } = z.object({ action: z.enum(['APPROVE', 'SHADOW_BAN', 'BAN']), reason: z.string().max(300).default('') }).parse(body);
    const data: Prisma.UserUpdateInput =
      action === 'APPROVE'
        ? { status: 'ACTIVE', shadowBanned: false, withdrawBlocked: false, captchaRequired: false, riskScore: 0 }
        : action === 'SHADOW_BAN'
          ? { status: 'RESTRICTED', shadowBanned: true, withdrawBlocked: true }
          : { status: 'BANNED', banReason: reason || 'Антифрод', shadowBanned: true };
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data }),
      this.prisma.riskEvent.updateMany({ where: { userId, reviewed: false }, data: { reviewed: true, reviewedBy: admin.telegramId } }),
      ...(action !== 'APPROVE' ? [this.prisma.ban.create({ data: { userId, kind: action === 'BAN' ? 'BAN' : 'SHADOW', reason: reason || 'risk review', createdBy: admin.telegramId } })] : []),
    ]);
    await this.audit.admin(admin, `risk.${action.toLowerCase()}`, userId, { reason });
    return { ok: true };
  }

  @Get('risk/links/:userId')
  @RequirePerm('risk.manage')
  links(@Param('userId') userId: string) {
    return this.fingerprint.links(userId);
  }

  @Get('risk/captcha-history')
  @RequirePerm('risk.manage')
  captchaHistory(@Query('userId') userId?: string) {
    return this.prisma.captchaAttempt.findMany({ where: userId ? { userId } : {}, include: { captcha: { select: { kind: true, trigger: true, channel: true } }, user: { select: { telegramId: true, username: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  @Get('risk/events')
  @RequirePerm('risk.manage')
  riskEvents(@Query('decision') decision?: string) {
    return this.prisma.riskEvent.findMany({ where: decision ? { decision } : {}, include: { user: { select: { telegramId: true, username: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  /** Устройства с наибольшим числом аккаунтов (карта связей). */
  @Get('risk/devices')
  @RequirePerm('risk.manage')
  async devices() {
    const groups = await this.prisma.deviceFingerprint.groupBy({ by: ['hash'], _count: { _all: true }, having: { hash: { _count: { gt: 1 } } }, orderBy: { _count: { hash: 'desc' } }, take: 50 });
    const rows = await this.prisma.deviceFingerprint.findMany({ where: { hash: { in: groups.map((g) => g.hash) } }, include: { user: { select: { id: true, telegramId: true, username: true, riskScore: true, status: true } } } });
    return groups.map((g) => ({ hash: g.hash, count: g._count._all, users: rows.filter((r) => r.hash === g.hash).map((r) => ({ ...r.user, ip: r.ip })) }));
  }

  // ================================================================ Админы (только владелец)

  /** Счётчики для меню админки: сколько требует внимания. */
  @Get('badges')
  @RequirePerm('dashboard.view')
  async badges() {
    const [wd, support, giveaways] = await Promise.all([
      this.prisma.withdrawalRequest.groupBy({ by: ['status'], where: { status: { in: ['PENDING', 'PROCESSING'] } }, _count: { _all: true } }),
      this.prisma.supportTicket.count({ where: { status: 'OPEN' } }),
      this.prisma.giveaway.count({ where: { status: 'ACTIVE' } }),
    ]);
    return { withdrawals: Object.fromEntries(wd.map((r) => [r.status, r._count._all])), support, giveaways };
  }

  @Get('admins')
  @RequirePerm('admins.manage')
  admins() {
    return this.prisma.adminUser.findMany({ orderBy: { createdAt: 'asc' } });
  }

  @Post('admins')
  @RequirePerm('admins.manage')
  @Critical()
  async upsertAdmin(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { telegramId, role, enabled, name } = z.object({ telegramId: z.string().regex(/^\d+$/), role: z.enum(['OWNER', 'ADMIN', 'MODERATOR', 'ANALYST']), enabled: z.boolean().default(true), name: z.string().max(64).optional() }).parse(body);
    if (telegramId === admin.telegramId && (!enabled || role !== 'OWNER')) throw Errors.validation('Нельзя понизить или отключить себя');
    const row = await this.prisma.adminUser.upsert({ where: { telegramId }, create: { telegramId, role, enabled, name, addedBy: admin.telegramId }, update: { role, enabled, name } });
    await this.audit.admin(admin, 'admins.upsert', telegramId, { role, enabled });
    return row;
  }

  @Delete('admins/:telegramId')
  @RequirePerm('admins.manage')
  @Critical()
  async removeAdmin(@Param('telegramId') telegramId: string, @CurrentAdmin() admin: AdminPrincipal) {
    if (telegramId === admin.telegramId) throw Errors.validation('Нельзя удалить себя');
    const row = await this.prisma.adminUser.findUnique({ where: { telegramId } });
    if (!row) throw Errors.notFound('Администратор');
    // Запись из ADMIN_IDS удалять бессмысленно (вернётся при старте) — отключаем.
    if (row.addedBy === 'env') await this.prisma.adminUser.update({ where: { telegramId }, data: { enabled: false } });
    else await this.prisma.adminUser.delete({ where: { telegramId } });
    await this.audit.admin(admin, 'admins.remove', telegramId, { fromEnv: row.addedBy === 'env' });
    return { ok: true, disabledOnly: row.addedBy === 'env' };
  }
}
