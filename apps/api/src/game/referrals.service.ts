import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { User } from '@prisma/client';
import { ReferralInfoDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { PlayerService } from './player.service';
import { maskName, startOfUtcWeek } from '../common/util';

/**
 * Рефералы:
 *  - друг получает +N прокрутов, когда ПРОШЁЛ КАПЧУ (а не просто зашёл);
 *  - пригласивший получает +N, когда друг впервые крутит И выполнены условия
 *    холда (капча, ОП, минимум прокрутов, возраст, низкий риск). До этого — PENDING.
 */
@Injectable()
export class ReferralsService implements OnModuleInit {
  private readonly logger = new Logger(ReferralsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
    private readonly player: PlayerService,
  ) {}

  onModuleInit() {
    this.events.on('captcha.passed', ({ userId }) => this.onCaptchaPassed(userId));
    this.events.on('spin.created', ({ userId, first }) => (first ? this.tryQualify(userId) : undefined));
  }

  async onCaptchaPassed(userId: string) {
    const ref = await this.prisma.referral.findUnique({ where: { referredId: userId } });
    if (!ref || ref.friendRewardGranted || ref.status === 'REJECTED') return;
    const cfg = await this.settings.get('referral');
    const r = await this.prisma.referral.updateMany({ where: { id: ref.id, friendRewardGranted: false }, data: { friendRewardGranted: true } });
    if (r.count > 0 && cfg.friendSpins > 0) {
      await this.prisma.user.update({ where: { id: userId }, data: { spinsBalance: { increment: cfg.friendSpins } } });
    }
  }

  /** Проверка условий холда для одного приглашённого. */
  async tryQualify(referredId: string) {
    const ref = await this.prisma.referral.findUnique({ where: { referredId }, include: { referred: true, referrer: true } });
    if (!ref || ref.status === 'REWARDED' || ref.status === 'REJECTED') return;
    const cfg = await this.settings.get('referral');
    const u = ref.referred;
    const now = Date.now();

    if (u.riskScore > cfg.maxRiskScore || u.shadowBanned || u.status === 'BANNED') {
      await this.prisma.referral.update({ where: { id: ref.id }, data: { status: 'REJECTED', rejectReason: `risk:${u.riskScore}` } });
      await this.audit.event('REFERRAL_REJECTED', { referralId: ref.id, risk: u.riskScore }, { userId: ref.referrerId, severity: 'WARN' });
      return;
    }
    const channelsRequired = (await this.prisma.requiredChannel.count({ where: { enabled: true } })) > 0;
    const conditions = {
      captcha: Boolean(u.captchaPassedAt),
      channels: !channelsRequired || Boolean(u.channelsOkAt),
      spins: u.totalSpins >= Math.max(1, cfg.minSpins),
      age: now - u.createdAt.getTime() >= cfg.minHours * 3_600_000,
    };
    // Не все условия выполнены — реферал остаётся в холде (PENDING) до следующей проверки.
    if (!Object.values(conditions).every(Boolean)) return;
    const r = await this.prisma.referral.updateMany({
      where: { id: ref.id, referrerRewardGranted: false, status: { in: ['PENDING', 'QUALIFIED'] } },
      data: { status: 'REWARDED', referrerRewardGranted: true, qualifiedAt: new Date() },
    });
    if (r.count > 0 && cfg.referrerSpins > 0) {
      await this.prisma.user.update({ where: { id: ref.referrerId }, data: { spinsBalance: { increment: cfg.referrerSpins } } });
    }
  }

  /** Периодическая обработка холда (планировщик раз в 10 минут). */
  async processHolds(limit = 500) {
    const pending = await this.prisma.referral.findMany({
      where: { status: { in: ['PENDING', 'QUALIFIED'] }, referred: { totalSpins: { gt: 0 } } },
      select: { referredId: true },
      take: limit,
      orderBy: { createdAt: 'asc' },
    });
    for (const p of pending) await this.tryQualify(p.referredId);
    return pending.length;
  }

  async weekTop(limit = 10) {
    const rows = await this.prisma.referral.groupBy({
      by: ['referrerId'],
      where: { status: 'REWARDED', qualifiedAt: { gte: startOfUtcWeek() } },
      _count: { _all: true },
      orderBy: { _count: { referrerId: 'desc' } },
      take: limit,
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.referrerId) } } });
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((r) => ({ maskedName: maskName(byId.get(r.referrerId)?.username, byId.get(r.referrerId)?.firstName), count: r._count._all }));
  }

  async info(user: User, refLink: string): Promise<ReferralInfoDto> {
    const [invited, pending, top, chanceInfo, chanceCfg] = await Promise.all([
      this.prisma.referral.count({ where: { referrerId: user.id, status: { in: ['REWARDED', 'QUALIFIED'] } } }),
      this.prisma.referral.count({ where: { referrerId: user.id, status: 'PENDING' } }),
      this.weekTop(),
      this.player.chanceFor(user),
      this.settings.get('chance'),
    ]);
    return {
      refLink,
      invited,
      active: chanceInfo.activeFriends,
      pending,
      weekTop: top,
      chance: chanceInfo.chance,
      boostedLeft: chanceInfo.boostedLeft,
      boostedPerDay: chanceCfg.boostedSpinsPerDay,
    };
  }
}
