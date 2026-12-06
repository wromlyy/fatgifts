import { Injectable } from '@nestjs/common';
import type { Task, User } from '@prisma/client';
import { TaskDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { ChannelsService } from '../channels/channels.service';
import { PlayerService } from './player.service';
import { Errors } from '../common/errors';
import { dayKey } from '../common/util';

/** Задания (подписка, приглашения, серия, покупка, ежедневный бонус) и промокоды. */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly channels: ChannelsService,
    private readonly player: PlayerService,
  ) {}

  private periodKey(t: Task) {
    return t.period === 'DAILY' ? dayKey() : 'ONCE';
  }

  private async progress(t: Task, user: User): Promise<number> {
    switch (t.kind) {
      case 'DAILY':
        return 1;
      case 'INVITE':
        return this.prisma.referral.count({ where: { referrerId: user.id, status: 'REWARDED' } });
      case 'STREAK':
        return this.player.effectiveStreak(user);
      case 'PURCHASE':
        return this.prisma.payment.count({ where: { userId: user.id, status: 'PAID' } });
      case 'SUBSCRIBE': {
        if (!t.channelId) return 0;
        const ch = await this.prisma.requiredChannel.findUnique({ where: { id: t.channelId } });
        if (!ch) return 0;
        return (await this.channels.isMember(ch, user)) ? 1 : 0;
      }
      default:
        return 0;
    }
  }

  async list(user: User): Promise<TaskDto[]> {
    if (!(await this.settings.get('features')).tasks) return [];
    const tasks = await this.prisma.task.findMany({ where: { enabled: true }, orderBy: { sortOrder: 'asc' } });
    const done = await this.prisma.taskCompletion.findMany({ where: { userId: user.id, taskId: { in: tasks.map((t) => t.id) } } });
    const doneSet = new Set(done.map((d) => `${d.taskId}:${d.periodKey}`));
    const out: TaskDto[] = [];
    for (const t of tasks) {
      const isDone = doneSet.has(`${t.id}:${this.periodKey(t)}`);
      const progress = isDone ? t.target : Math.min(t.target, await this.progress(t, user));
      let url = t.url;
      if (t.kind === 'SUBSCRIBE' && t.channelId && !url) {
        const ch = await this.prisma.requiredChannel.findUnique({ where: { id: t.channelId } });
        url = ch?.inviteLink ?? (ch?.chatId.startsWith('@') ? `https://t.me/${ch.chatId.slice(1)}` : null);
      }
      out.push({
        id: t.id,
        kind: t.kind,
        title: t.title,
        description: t.description,
        url,
        rewardCoins: t.rewardCoins,
        rewardSpins: t.rewardSpins,
        progress,
        target: t.target,
        done: isDone,
        claimable: !isDone && progress >= t.target,
      });
    }
    return out;
  }

  async claim(user: User, taskId: string) {
    const t = await this.prisma.task.findFirst({ where: { id: taskId, enabled: true } });
    if (!t) throw Errors.notFound('Задание');
    const progress = await this.progress(t, user);
    if (progress < t.target) throw Errors.notAllowed('Задание ещё не выполнено');
    const periodKey = this.periodKey(t);
    try {
      await this.prisma.$transaction([
        this.prisma.taskCompletion.create({ data: { taskId: t.id, userId: user.id, periodKey } }),
        this.prisma.user.update({ where: { id: user.id }, data: { coins: { increment: t.rewardCoins }, spinsBalance: { increment: t.rewardSpins } } }),
      ]);
    } catch {
      throw Errors.notAllowed('Награда уже получена');
    }
    return { coins: t.rewardCoins, spins: t.rewardSpins };
  }

  async redeemPromo(user: User, rawCode: string) {
    if (!(await this.settings.get('features')).promo) throw Errors.notAllowed('Промокоды отключены');
    const code = rawCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw Errors.validation('Неверный формат промокода');
    return this.prisma.$transaction(async (tx) => {
      const promo = await tx.promoCode.findUnique({ where: { code } });
      if (!promo || !promo.enabled) throw Errors.notFound('Промокод');
      if (promo.expiresAt && promo.expiresAt <= new Date()) throw Errors.notAllowed('Срок промокода истёк');
      if (promo.boundUserId && promo.boundUserId !== user.id) throw Errors.notAllowed('Промокод предназначен другому игроку');
      const r = await tx.promoCode.updateMany({
        where: { id: promo.id, ...(promo.maxUses !== null ? { usedCount: { lt: promo.maxUses } } : {}) },
        data: { usedCount: { increment: 1 } },
      });
      if (r.count === 0) throw Errors.notAllowed('Лимит активаций исчерпан');
      try {
        await tx.promoRedemption.create({ data: { promoId: promo.id, userId: user.id } });
      } catch {
        throw Errors.notAllowed('Вы уже активировали этот промокод');
      }
      await tx.user.update({ where: { id: user.id }, data: { coins: { increment: promo.rewardCoins }, spinsBalance: { increment: promo.rewardSpins } } });
      return { coins: promo.rewardCoins, spins: promo.rewardSpins };
    });
  }
}
