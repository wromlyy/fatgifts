import { Injectable, Logger } from '@nestjs/common';
import { CollectiblesService } from './collectibles.service';
import type { User } from '@prisma/client';
import { parseGiveawayStartParam, computeChance, ChanceBreakdown, MeDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { TelegramService } from '../telegram/telegram.service';
import { randomToken } from '../common/crypto';
import { addDays, dayKey, yesterdayKey } from '../common/util';
import { CampaignsService } from './campaigns.service';
import { AuditService } from '../common/audit.service';
import { Cached } from '../common/cached';
import { resolveAdmin } from '../admin/admin-auth';

export interface TelegramProfile {
  id: number | string;
  username?: string;
  first_name?: string;
  last_name?: string;
  language_code?: string;
  is_premium?: boolean;
  photo_url?: string;
}

/** Профиль игрока: создание из Telegram, расчёт шанса, DTO «me». */
@Injectable()
export class PlayerService {
  private readonly logger = new Logger(PlayerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramService,
    private readonly campaigns: CampaignsService,
    private readonly audit: AuditService,
    private readonly collectibles: CollectiblesService,
  ) {}

  /**
   * Один Telegram-аккаунт = один профиль (telegramId unique). Реферер
   * фиксируется только при создании профиля; награды — после капчи.
   */
  async ensureUser(tg: TelegramProfile, opts: { startParam?: string; chatId?: string; viaBot?: boolean } = {}): Promise<{ user: User; created: boolean }> {
    const telegramId = String(tg.id);
    const profile = {
      username: tg.username ?? null,
      firstName: tg.first_name ?? null,
      lastName: tg.last_name ?? null,
      languageCode: tg.language_code ?? null,
      isPremium: Boolean(tg.is_premium),
      ...(tg.photo_url ? { photoUrl: tg.photo_url } : {}),
    };
    const existing = await this.prisma.user.findUnique({ where: { telegramId } });
    if (existing) {
      const unchanged = Object.entries(profile).every(([k, v]) => existing[k as keyof User] === v);
      if (unchanged && !opts.chatId && existing.lastSeenAt && Date.now() - existing.lastSeenAt.getTime() < 30000) {
        return { user: existing, created: false };
      }
      const user = await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          ...profile,
          ...(opts.chatId ? { chatId: opts.chatId, botStarted: true, botBlocked: false } : {}),
          lastSeenAt: new Date(),
        },
      });
      return { user, created: false };
    }

    let referrerId: string | null = null;
    const start = opts.startParam ?? '';
    const refCode = /^ref_([A-Za-z0-9_-]{4,32})$/.exec(start)?.[1] ?? parseGiveawayStartParam(start)?.refCode;
    if (refCode) {
      const referrer = await this.prisma.user.findUnique({ where: { refCode } });
      if (referrer && referrer.telegramId !== telegramId) referrerId = referrer.id;
    }

    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const u = await tx.user.create({
          data: {
            telegramId,
            ...profile,
            refCode: randomToken(6).replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || randomToken(6),
            referrerId,
            chatId: opts.chatId ?? null,
            botStarted: Boolean(opts.viaBot),
            lastSeenAt: new Date(),
          },
        });
        if (referrerId) await tx.referral.create({ data: { referrerId, referredId: u.id } });
        return u;
      });
      this.logger.log({ msg: 'user created', userId: user.id, referred: Boolean(referrerId) });
      return { user, created: true };
    } catch (err) {
      // Гонка двух одновременных запросов на создание: возвращаем существующего.
      const again = await this.prisma.user.findUnique({ where: { telegramId } });
      if (again) return { user: again, created: false };
      throw err;
    }
  }

  /** Бонусные прокруты активных акций — один раз на акцию. */
  async grantCampaignBonuses(user: User) {
    for (const c of await this.campaigns.active()) {
      if (c.bonusSpins <= 0) continue;
      const marker = `campaign:${c.id}`;
      const already = await this.prisma.auditEvent.findFirst({ where: { userId: user.id, type: 'CAMPAIGN_BONUS', detailsJson: { contains: marker } } });
      if (already) continue;
      await this.prisma.user.update({ where: { id: user.id }, data: { spinsBalance: { increment: c.bonusSpins } } });
      await this.audit.event('CAMPAIGN_BONUS', { marker, spins: c.bonusSpins }, { userId: user.id });
    }
  }

  effectiveStreak(user: Pick<User, 'streakDays' | 'lastStreakDay'>, now = new Date()): number {
    if (!user.lastStreakDay) return 0;
    if (user.lastStreakDay === dayKey(now) || user.lastStreakDay === yesterdayKey(now)) return user.streakDays;
    return 0;
  }

  boostedLeft(user: Pick<User, 'dailyBoostDay' | 'dailyBoostUsed'>, perDay: number, now = new Date()): number {
    if (user.dailyBoostDay !== dayKey(now)) return perDay;
    return Math.max(0, perDay - user.dailyBoostUsed);
  }

  async activeFriends(userId: string): Promise<number> {
    const [chance, referral] = await Promise.all([this.settings.get('chance'), this.settings.get('referral')]);
    const since = addDays(new Date(), -chance.activeFriendDays);
    return this.prisma.referral.count({
      where: {
        referrerId: userId,
        status: { in: ['QUALIFIED', 'REWARDED'] },
        referred: { lastSpinAt: { gte: since }, riskScore: { lte: referral.maxRiskScore }, shadowBanned: false, status: { not: 'BANNED' } },
      },
    });
  }

  async chanceFor(user: User, opts: { exchangeSpin?: boolean; paidSpin?: boolean; forceBoost?: boolean } = {}): Promise<{ chance: ChanceBreakdown; boostedLeft: number; activeFriends: number }> {
    const s = await this.settings.get('chance');
    const [activeFriends, campaigns] = await Promise.all([this.activeFriends(user.id), this.campaigns.active()]);
    const boostedLeft = this.boostedLeft(user, s.boostedSpinsPerDay);
    const chance = computeChance({
      settings: s,
      streakDays: this.effectiveStreak(user),
      activeFriends,
      boosted: opts.forceBoost ?? boostedLeft > 0,
      campaigns,
      exchangeSpin: opts.exchangeSpin,
      paidSpin: opts.paidSpin,
    });
    return { chance, boostedLeft, activeFriends };
  }

  /** Сколько игроков сделало столько-то круток: один обход индекса в минуту вместо двух на каждый запрос профиля. */
  private readonly spinTotals = new Cached(60_000, async () => {
    const rows = await this.prisma.user.groupBy({ by: ['totalSpins'], _count: { _all: true }, orderBy: { totalSpins: 'asc' } });
    return rows.map((r) => ({ spins: r.totalSpins, users: r._count._all }));
  });

  async percentile(user: User): Promise<number> {
    let below = 0;
    let total = 0;
    for (const { spins, users } of await this.spinTotals.get()) {
      if (spins < user.totalSpins) below += users;
      total += users;
    }
    return total > 1 ? Math.min(100, Math.floor((below / (total - 1)) * 100)) : 100;
  }

  async me(userOrId: User | string): Promise<MeDto> {
    const user = typeof userOrId === 'string' ? await this.prisma.user.findUniqueOrThrow({ where: { id: userOrId } }) : userOrId;
    const now = new Date();
    const [referralCfg, branding, content, collectibles, wheelsCfg, withdrawalCfg, seasonCfg] = await Promise.all([this.settings.get('referral'), this.settings.get('branding'), this.settings.content(), this.collectibles.forUser(user.id), this.settings.get('wheels'), this.settings.get('withdrawal'), this.settings.get('season')]);
    const [{ chance, boostedLeft, activeFriends }, friendsTotal, percentile, maintenance, admin] = await Promise.all([
      this.chanceFor(user),
      this.prisma.referral.count({ where: { referrerId: user.id, status: { in: ['QUALIFIED', 'REWARDED', 'PENDING'] } } }),
      this.percentile(user),
      this.settings.get('maintenance'),
      resolveAdmin(this.prisma, user.telegramId),
    ]);
    const caps = collectibles.find((c) => c.id === 'caps') ?? collectibles[0];
    return {
      id: user.id,
      telegramId: user.telegramId,
      username: user.username,
      firstName: user.firstName,
      photoUrl: user.photoUrl,
      coins: user.coins,
      spinsBalance: user.spinsBalance + user.exchangeSpins + user.paidSpins,
      paidSpins: user.paidSpins,
      paidMultiplier: (await this.settings.get('chance')).paidMultiplier ?? 1,
      freeSpinAvailable: !user.nextFreeSpinAt || user.nextFreeSpinAt <= now,
      nextFreeSpinAt: user.nextFreeSpinAt && user.nextFreeSpinAt > now ? user.nextFreeSpinAt.toISOString() : null,
      serverTime: now.toISOString(),
      streakDays: this.effectiveStreak(user, now),
      totalSpins: user.totalSpins,
      totalWins: user.totalWins,
      starsSpent: user.starsSpent,
      createdAt: user.createdAt.toISOString(),
      refLink: this.telegram.refLink(user.refCode),
      captchaRequired: !user.captchaPassedAt || user.captchaRequired,
      chance,
      boostedLeft,
      activeFriends,
      friendsTotal,
      percentile,
      maintenance,
      isAdmin: Boolean(admin),
      inviteReward: referralCfg.referrerSpins,
      ui: {
        appName: branding.appName,
        loseEmojiId: branding.loseEmojiId,
        texts: Object.fromEntries(Object.entries(content).filter(([k]) => /^(lose|win|withdraw)\./.test(k))),
        contactUsername: withdrawalCfg.contactUsername ? `@${withdrawalCfg.contactUsername.replace(/^@/, '')}` : '',
        premiumSpinCoins: Math.max(0, wheelsCfg.premiumSpinCoins ?? 0),
        season: seasonCfg.active,
      },
      caps: caps ? { count: caps.count, target: caps.target, name: caps.name, iconUrl: caps.iconUrl, reward: caps.reward } : { count: 0, target: 4, name: 'Кепки', iconUrl: '/prizes/cap.svg', reward: null },
      collectibles,
    };
  }
}
