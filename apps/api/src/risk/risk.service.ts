import { Injectable, Logger } from '@nestjs/common';
import type { User } from '@prisma/client';
import type { RiskDecision } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { KvService } from '../common/kv.service';
import { AuditService } from '../common/audit.service';
import { Cached } from '../common/cached';
import { EventsService } from '../common/events.service';
import { addDays, parseJson, subnetOf } from '../common/util';

export type RiskAction = 'AUTH' | 'SPIN' | 'WITHDRAW' | 'REFERRAL' | 'CAPTCHA' | 'PAYMENT';

export interface RiskContext {
  ip?: string | null;
  deviceHash?: string | null;
  /** Дополнительные сигналы от вызывающего (например, возраст initData). */
  extra?: { name: string; points: number; device?: boolean }[];
}

export interface RiskSignal {
  name: string;
  points: number;
  /** Сигнал основан на устройстве/fingerprint: не может быть единственной причиной автобана. */
  device?: boolean;
}

export interface RiskAssessment {
  score: number;
  decision: RiskDecision;
  signals: RiskSignal[];
}

/**
 * Риск-скор 0–100 для пользователя и действия. Сигналы суммируются, итог
 * ограничен 0..100, решение — по порогам из настроек (risk.*).
 */
@Injectable()
export class RiskService {
  private readonly logger = new Logger(RiskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly kv: KvService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  private readonly blacklist = new Cached(5_000, async () => parseJson<string[]>((await this.prisma.setting.findUnique({ where: { key: 'risk.blacklist' } }))?.value, []));

  /** Оценка возраста Telegram-аккаунта по диапазону user_id (эвристика, только сигнал). */
  static telegramAgeSignal(telegramId: string): RiskSignal | null {
    const id = Number(telegramId);
    if (!Number.isFinite(id)) return null;
    if (id >= 7_500_000_000) return { name: 'tg_id_very_new', points: 12 };
    if (id >= 6_500_000_000) return { name: 'tg_id_new', points: 6 };
    if (id < 1_000_000_000) return { name: 'tg_id_old', points: -8 };
    return null;
  }

  /** Регистрирует действие и возвращает сигналы частоты/ритма. */
  private async rhythmSignals(userId: string, action: RiskAction): Promise<RiskSignal[]> {
    const signals: RiskSignal[] = [];
    const key = `risk:ts:${userId}:${action}`;
    const now = Date.now();
    const list = parseJson<number[]>(await this.kv.get(key), []).filter((t) => now - t < 10 * 60_000);
    list.push(now);
    while (list.length > 12) list.shift();
    await this.kv.set(key, JSON.stringify(list), 900);

    const lastMinute = list.filter((t) => now - t < 60_000).length;
    if (lastMinute > 30) signals.push({ name: 'high_frequency', points: 15 });

    if (list.length >= 6) {
      const intervals = list.slice(1).map((t, i) => t - list[i]);
      const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const sd = Math.sqrt(intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length);
      if (mean < 20_000 && sd < 80) signals.push({ name: 'uniform_intervals', points: 20 });
      const min = Math.min(...intervals);
      if (action === 'SPIN' && min < 900) signals.push({ name: 'inhuman_click_speed', points: 10 });
    }
    return signals;
  }

  async assess(user: User, action: RiskAction, ctx: RiskContext = {}): Promise<RiskAssessment> {
    const cfg = await this.settings.get('risk');
    const signals: RiskSignal[] = [];
    const now = new Date();

    // Возраст в приложении
    const ageH = (now.getTime() - user.createdAt.getTime()) / 3_600_000;
    if (ageH < 1) signals.push({ name: 'app_age_lt_1h', points: 15 });
    else if (ageH < 24) signals.push({ name: 'app_age_lt_24h', points: 8 });

    // Профиль Telegram
    const tgAge = RiskService.telegramAgeSignal(user.telegramId);
    if (tgAge) signals.push(tgAge);
    if (!user.username) signals.push({ name: 'no_username', points: 5 });
    if (!user.photoUrl) signals.push({ name: 'no_photo', points: 5 });
    if (user.isPremium) signals.push({ name: 'premium', points: -12 });

    // Устройство
    const deviceHash = ctx.deviceHash ?? user.lastDeviceHash;
    if (deviceHash) {
      const accounts = await this.prisma.deviceFingerprint.count({ where: { hash: deviceHash } });
      if (accounts > cfg.maxAccountsPerDevice) signals.push({ name: 'device_over_limit', points: 25, device: true });
      else if (accounts > 1) signals.push({ name: 'device_shared', points: 10, device: true });
    } else if (action !== 'CAPTCHA') {
      signals.push({ name: 'no_device_outside_app', points: 10, device: true });
    }

    // IP и подсеть
    const ip = ctx.ip === undefined ? user.lastIp : ctx.ip;
    if (ip) {
      const since = addDays(now, -1);
      // Нужен только факт превышения порога: у мобильных операторов за одним IP тысячи игроков.
      const [sameIp, sameSubnet] = await Promise.all([
        this.prisma.deviceFingerprint.groupBy({ by: ['userId'], where: { ip, lastSeenAt: { gte: since } }, orderBy: { userId: 'asc' }, take: 6 }),
        this.prisma.deviceFingerprint.groupBy({ by: ['userId'], where: { subnet: subnetOf(ip) ?? '-', lastSeenAt: { gte: since } }, orderBy: { userId: 'asc' }, take: 16 }),
      ]);
      if (sameIp.length > 5) signals.push({ name: 'ip_many_accounts', points: 10, device: true });
      if (sameSubnet.length > 15) signals.push({ name: 'subnet_many_accounts', points: 10, device: true });
      const blacklist = await this.blacklist.get();
      const sub = subnetOf(ip);
      if (blacklist.some((b) => b === ip || b === sub || (b.endsWith('.') && ip.startsWith(b)))) {
        signals.push({ name: 'ip_blacklisted_or_datacenter', points: 30, device: true });
      }
    }

    // Ритм действий
    signals.push(...(await this.rhythmSignals(user.id, action)));

    // Реферальные цепочки
    const hourAgo = new Date(now.getTime() - 3_600_000);
    const recentInvites = await this.prisma.referral.findMany({
      where: { referrerId: user.id, createdAt: { gte: hourAgo } },
      select: { referred: { select: { totalSpins: true, lastDeviceHash: true } } },
    });
    if (recentInvites.length >= 10) {
      const inactive = recentInvites.filter((r) => r.referred.totalSpins === 0).length;
      if (inactive / recentInvites.length > 0.8) signals.push({ name: 'referral_burst_inactive', points: 15 });
    }
    if (deviceHash && recentInvites.some((r) => r.referred.lastDeviceHash === deviceHash)) {
      signals.push({ name: 'referral_same_device', points: 25, device: true });
    }
    if (user.referrerId) {
      const mutual = await this.prisma.user.findFirst({ where: { id: user.referrerId, referrerId: user.id } });
      if (mutual) signals.push({ name: 'mutual_referral', points: 20 });
      if (deviceHash) {
        const sameAsReferrer = await this.prisma.deviceFingerprint.findFirst({ where: { userId: user.referrerId, hash: deviceHash } });
        if (sameAsReferrer) signals.push({ name: 'referrer_same_device', points: 25, device: true });
      }
    }

    // Капча
    if (user.captchaFailTotal >= 3) signals.push({ name: 'captcha_fails', points: Math.min(20, user.captchaFailTotal * 3) });

    for (const e of ctx.extra ?? []) signals.push(e);

    const score = Math.max(0, Math.min(100, signals.reduce((a, s) => a + s.points, 0)));
    const nonDeviceScore = Math.max(0, signals.filter((s) => !s.device).reduce((a, s) => a + s.points, 0));
    let decision: RiskDecision = 'ALLOW';
    if (score >= cfg.banAt && cfg.autoBanEnabled && nonDeviceScore >= cfg.captchaAt) decision = 'BAN';
    else if (score >= cfg.shadowBanAt) decision = 'SHADOW_BAN';
    else if (score >= cfg.blockWithdrawalAt) decision = 'BLOCK_WITHDRAWAL';
    else if (score >= cfg.captchaAt) decision = 'CAPTCHA';

    await this.apply(user, action, { score, decision, signals });
    return { score, decision, signals };
  }

  private async apply(user: User, action: RiskAction, a: RiskAssessment) {
    const data: Record<string, unknown> = { riskScore: a.score, riskUpdatedAt: new Date() };
    if (a.decision !== 'ALLOW') {
      // Повторная капча по риску — не чаще раза в 30 минут, иначе игрок
      // с устойчиво высоким скором попадёт в бесконечный цикл проверок.
      const recentSolve = await this.prisma.captcha.findFirst({
        where: { userId: user.id, solvedAt: { gte: new Date(Date.now() - 30 * 60_000) } },
        select: { id: true },
      });
      if (!recentSolve) data.captchaRequired = true;
      if (a.decision === 'SHADOW_BAN' || a.decision === 'BAN') data.shadowBanned = true;
      if (a.decision !== 'CAPTCHA') data.withdrawBlocked = true;
      if (user.status === 'ACTIVE') data.status = 'SUSPICIOUS';
      if (a.decision === 'BAN') {
        data.status = 'BANNED';
        data.banReason = 'Автоматическая блокировка антифрод-системой';
      }
    }
    // Скор не изменился — не переписываем профиль на каждую крутку.
    const fresh = user.riskUpdatedAt && Date.now() - user.riskUpdatedAt.getTime() < 10 * 60_000;
    if (a.decision !== 'ALLOW' || user.riskScore !== a.score || !fresh) await this.prisma.user.updateMany({ where: { id: user.id }, data });

    if (a.decision === 'ALLOW') return;
    await this.prisma.riskEvent.create({
      data: { userId: user.id, action, score: a.score, decision: a.decision, signalsJson: JSON.stringify(a.signals) },
    });
    if (a.decision === 'BAN') {
      await this.prisma.ban.create({ data: { userId: user.id, kind: 'BAN', reason: 'auto: risk score', createdBy: 'system' } });
    }
    await this.audit.event('RISK_TRIGGER', { action, score: a.score, decision: a.decision, signals: a.signals.map((s) => s.name) }, {
      userId: user.id,
      severity: a.decision === 'CAPTCHA' ? 'INFO' : 'WARN',
    });
    this.events.emit('risk.flagged', { userId: user.id, score: a.score, decision: a.decision, action });
    await this.checkSpike();
  }

  /** Алерт админам при всплеске подозрительной активности (не чаще раза в час). */
  private async checkSpike() {
    const cfg = await this.settings.get('risk');
    const count = await this.prisma.riskEvent.count({ where: { createdAt: { gte: new Date(Date.now() - 3_600_000) }, decision: { not: 'CAPTCHA' } } });
    if (count >= cfg.alertSpikePerHour && (await this.kv.setNx('alert:risk-spike', '1', 3600))) {
      this.events.emit('alert', { kind: 'risk_spike', text: `Всплеск подозрительной активности: ${count} срабатываний за час` });
    }
  }
}
