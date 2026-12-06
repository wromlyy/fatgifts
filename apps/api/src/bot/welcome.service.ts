import { Injectable, Logger } from '@nestjs/common';
import type { User } from '@prisma/client';
import { escapeTg } from '@fw/shared';
import { SettingsService } from '../settings/settings.service';
import { PlayerService } from '../game/player.service';
import { TelegramService } from '../telegram/telegram.service';
import { MessagingService, type MediaType } from '../system/messaging.service';
import { BroadcastService, ButtonsSchema, type Buttons } from './broadcast.service';

/**
 * Приветствие: баннер + текст с подстановками ({name}, {friends}, {chance}, {streak}…) + цветные кнопки.
 * Меняется в админке («Оформление и тексты → Приветствие в боте») и прямо в боте (/admin → Приветствие).
 */
@Injectable()
export class WelcomeService {
  private readonly logger = new Logger(WelcomeService.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly player: PlayerService,
    private readonly telegram: TelegramService,
    private readonly messaging: MessagingService,
    private readonly broadcasts: BroadcastService,
  ) {}

  async send(chatId: string | number, user: User, label?: string) {
    const [w, text, me, branding, chance, referral] = await Promise.all([
      this.settings.get('welcome'),
      this.settings.text('welcome.text'),
      this.player.me(user.id),
      this.settings.get('branding'),
      this.settings.get('chance'),
      this.settings.get('referral'),
    ]);
    const n = referral.referrerSpins;
    const vars: Record<string, string | number> = {
      name: user.firstName ?? user.username ?? 'друг',
      appName: branding.appName,
      refLink: me.refLink,
      friends: me.friendsTotal,
      chance: `${(me.chance.totalPpm / 10_000).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`,
      streak: me.streakDays,
      spins: Math.max(0, me.spinsBalance - me.paidSpins),
      premium: me.paidSpins,
      premiumX: chance.paidMultiplier,
      inviteSpins: n,
      inviteWord: n % 10 === 1 && n % 100 !== 11 ? 'прокрут' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'прокрута' : 'прокрутов',
    };
    const html = text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? escapeTg(String(vars[k])) : m));
    let buttons: Buttons = [];
    try {
      buttons = ButtonsSchema.parse(JSON.parse(w.buttonsJson || '[]'));
    } catch {
      buttons = [];
    }
    const kb = (await this.broadcasts.buildKeyboard(buttons, { vars })) ?? this.telegram.openAppKeyboard(label ?? (await this.settings.text('bot.openApp')));
    const r = await this.messaging.send(chatId, { html, mediaUrl: w.mediaUrl || null, mediaType: (w.mediaType as MediaType) || 'PHOTO', replyMarkup: kb });
    if (!r.ok && w.mediaUrl) {
      // Баннер недоступен (локальный адрес без https, удалённый файл) — шлём без картинки.
      this.logger.warn({ msg: 'welcome send failed, retry without media', error: r.description });
      return this.messaging.send(chatId, { html, replyMarkup: kb });
    }
    return r;
  }
}
