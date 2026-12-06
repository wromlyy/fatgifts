import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { KvService } from '../common/kv.service';
import { NotifyService } from './notify.service';
import { addDays, dayKey, fill, sleep, yesterdayKey } from '../common/util';

/**
 * Автотриггеры: напоминание о бесплатном прокруте, «серия сгорит»,
 * возврат неактивных. Дедупликация по пользователю и дню через KV.
 */
@Injectable()
export class TriggersService {
  private readonly logger = new Logger(TriggersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly kv: KvService,
    private readonly notify: NotifyService,
  ) {}

  private async sendOnce(kind: string, userId: string, chatId: string, text: string) {
    if (!(await this.kv.setNx(`trg:${kind}:${userId}:${dayKey()}`, '1', 2 * 86400))) return false;
    const res = await this.notify.toUser(chatId, text, true);
    await this.prisma.broadcast.updateMany({ where: { triggerKey: kind }, data: res.ok ? { sent: { increment: 1 }, delivered: { increment: 1 } } : { failed: { increment: 1 } } });
    await sleep(50);
    return res.ok;
  }

  async run() {
    const cfg = await this.settings.get('triggers');
    const now = new Date();
    const base = { botStarted: true, botBlocked: false, status: { not: 'BANNED' }, captchaPassedAt: { not: null } } as const;
    let sent = 0;

    if (cfg.freeSpinReminder) {
      const text = await this.settings.text('bot.freeSpinReady');
      const users = await this.prisma.user.findMany({
        where: { ...base, nextFreeSpinAt: { lte: now, gte: new Date(now.getTime() - 2 * 3_600_000) } },
        select: { id: true, chatId: true, telegramId: true },
        take: 500,
      });
      for (const u of users) if (await this.sendOnce('FREE_SPIN_READY', u.id, u.chatId ?? u.telegramId, text)) sent++;
    }

    if (cfg.streakExpiring && now.getUTCHours() >= 17) {
      const tpl = await this.settings.text('bot.streakExpiring');
      const users = await this.prisma.user.findMany({
        where: { ...base, lastStreakDay: yesterdayKey(now), streakDays: { gte: 2 } },
        select: { id: true, chatId: true, telegramId: true, streakDays: true },
        take: 500,
      });
      for (const u of users) if (await this.sendOnce('STREAK_EXPIRING', u.id, u.chatId ?? u.telegramId, fill(tpl, { days: u.streakDays }))) sent++;
    }

    if (cfg.winbackEnabled) {
      const text = await this.settings.text('bot.winback');
      const from = addDays(now, -(cfg.winbackDays + 1));
      const to = addDays(now, -cfg.winbackDays);
      const users = await this.prisma.user.findMany({ where: { ...base, lastSeenAt: { gte: from, lt: to } }, select: { id: true, chatId: true, telegramId: true }, take: 500 });
      for (const u of users) if (await this.sendOnce('WINBACK', u.id, u.chatId ?? u.telegramId, text)) sent++;
    }
    if (sent) this.logger.log({ msg: 'triggers sent', sent });
    return sent;
  }
}
