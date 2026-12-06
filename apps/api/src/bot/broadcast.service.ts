import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { Broadcast, Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from '../telegram/telegram.service';
import { SettingsService } from '../settings/settings.service';
import { LifecycleService } from '../common/lifecycle.service';
import { addDays, parseJson, sleep } from '../common/util';
import { Errors } from '../common/errors';
import { MessagingService, type MediaType } from '../system/messaging.service';

export const SegmentSchema = z.object({
  kind: z.enum(['ALL', 'ACTIVE', 'INACTIVE', 'STREAK', 'WITHDREW', 'PAYERS', 'NEVER_SPUN', 'REFERRER', 'LANGUAGE', 'IDS']),
  days: z.number().int().min(1).max(365).optional(),
  minStreak: z.number().int().min(1).optional(),
  referrerTelegramId: z.string().regex(/^\d+$/).optional(),
  language: z.string().max(8).optional(),
  ids: z.array(z.string().regex(/^\d+$/)).max(100_000).optional(),
});
export type Segment = z.infer<typeof SegmentSchema>;

/**
 * Кнопка сообщения. Варианты:
 *  - url — ссылка;
 *  - webApp (+path) — открыть Mini App (в каналах превращается в ссылку t.me/<bot>?startapp=…);
 *  - check — «Проверить подписку»: бот проверяет подписку на chatId и разово даёт spins прокрутов.
 */
export const ButtonSchema = z.object({
  text: z.string().min(1).max(64),
  url: z.string().url().max(2000).optional(),
  webApp: z.boolean().optional(),
  path: z.string().regex(/^\/[^\s]{0,200}$/).optional(),
  check: z.object({ chatId: z.string().regex(/^(@[A-Za-z0-9_]{4,64}|-\d{5,20})$/), spins: z.number().int().min(0).max(100).default(1) }).optional(),
  // Bot API 9.4: цвет кнопки и премиум-эмодзи перед текстом.
  style: z.enum(['primary', 'success', 'danger']).optional(),
  emoji: z.string().regex(/^\d{5,25}$/).optional(),
});
export const ButtonsSchema = z.array(z.array(ButtonSchema).min(1).max(4)).max(8);
export type Buttons = z.infer<typeof ButtonsSchema>;
export type Button = z.infer<typeof ButtonSchema>;

/** /?tab=giveaways&gw=ID → gw_ID для ссылок t.me/<bot>?startapp=… */
export function startParamFromPath(path?: string): string {
  if (!path) return '';
  const q = new URLSearchParams(path.split('?')[1] ?? '');
  if (q.get('gw')) return `gw_${q.get('gw')}`;
  if (q.get('tab')) return `tab_${q.get('tab')}`;
  return '';
}

/**
 * Рассылки через основной бот: очередь доставок в БД, ~25 сообщений/с,
 * ретраи при 429 (retry_after), 403 → пользователь помечается неактивным.
 * Пауза/продолжение/отмена, расписание, учёт кликов через редирект.
 */
@Injectable()
export class BroadcastService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(BroadcastService.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly settings: SettingsService,
    private readonly lifecycle: LifecycleService,
    private readonly messaging: MessagingService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 2_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  segmentWhere(seg: Segment): Prisma.UserWhereInput {
    const base: Prisma.UserWhereInput = { botStarted: true, botBlocked: false, status: { not: 'BANNED' } };
    const days = seg.days ?? 7;
    const since = addDays(new Date(), -days);
    switch (seg.kind) {
      case 'ACTIVE':
        return { ...base, lastSeenAt: { gte: since } };
      case 'INACTIVE':
        return { ...base, OR: [{ lastSeenAt: { lt: since } }, { lastSeenAt: null }] };
      case 'STREAK':
        return { ...base, streakDays: { gte: seg.minStreak ?? 2 } };
      case 'WITHDREW':
        return { ...base, withdrawals: { some: { status: { in: ['SENT', 'RECEIVED'] } } } };
      case 'PAYERS':
        return { ...base, starsSpent: { gt: 0 } };
      case 'NEVER_SPUN':
        return { ...base, totalSpins: 0 };
      case 'REFERRER':
        return { ...base, referrer: { telegramId: seg.referrerTelegramId ?? '-' } };
      case 'LANGUAGE':
        return { ...base, languageCode: seg.language ?? 'ru' };
      case 'IDS':
        return { ...base, telegramId: { in: seg.ids ?? [] } };
      default:
        return base;
    }
  }

  /**
   * Анонс розыгрыша в личку всем, кто запускал бота: тот же текст, что и пост в канал, кнопка «Участвовать».
   * Общий для админки (Mini App) и мастера в админ-боте. html — готовый announceHtml розыгрыша.
   */
  async announceGiveaway(g: { id: string; title: string; mediaUrl: string | null; mediaType: string | null; tgFileId?: string | null }, html: string, plainTitle: string, by: string): Promise<number | null> {
    if (!this.telegram.enabled) return null;
    // Медиа не теряется: длинный текст MessagingService отправит отдельным сообщением после анимации.
    // Анимация NFT уходит по сохранённому file_id (без повторной загрузки), иначе — файлом из uploads.
    const media = g.mediaUrl ? (g.mediaType === 'GIF' && g.tgFileId ? g.tgFileId : g.mediaUrl) : null;
    const b = await this.prisma.broadcast.create({
      data: {
        title: `Розыгрыш: ${plainTitle}`.slice(0, 120),
        text: html,
        parseMode: 'HTML',
        mediaUrl: media,
        mediaType: media ? (g.mediaType === 'VIDEO' ? 'VIDEO' : g.mediaType === 'GIF' ? 'ANIMATION' : 'PHOTO') : null,
        buttonsJson: JSON.stringify([[{ text: 'Участвовать', webApp: true, path: `/?tab=giveaways&gw=${g.id}` }]]),
        segmentJson: JSON.stringify({ kind: 'ALL' }),
        createdBy: by,
      },
    });
    const started = await this.start(b.id);
    return started.total;
  }

  async countSegment(seg: Segment) {
    return this.prisma.user.count({ where: this.segmentWhere(seg) });
  }

  /**
   * Клавиатура. В личке web_app-кнопки открывают Mini App сразу; в каналах Telegram их запрещает,
   * поэтому там они становятся ссылками t.me/<bot>?startapp=…  «Проверить подписку» — callback chk:…
   */
  async keyboard(b: Pick<Broadcast, 'id' | 'buttonsJson'>, deliveryId: string | null, inChannel = false) {
    return this.buildKeyboard(parseJson<Buttons>(b.buttonsJson, []), { ownerId: b.id, deliveryId, inChannel });
  }

  /**
   * Клавиатура из кнопок редактора. vars — подстановки в текст и ссылку ({refLink}, {name}…),
   * ownerId — для callback «Проверить подписку» (chk:<ownerId>:<ряд>:<кнопка>).
   */
  async buildKeyboard(buttons: Buttons, opts: { ownerId?: string; deliveryId?: string | null; inChannel?: boolean; vars?: Record<string, string | number> } = {}) {
    if (!buttons.length) return undefined;
    const base = this.telegram.webAppUrl('');
    const sub = (v: string, enc = false) => v.replace(/\{(\w+)\}/g, (m, k) => (opts.vars && k in opts.vars ? (enc ? encodeURIComponent(String(opts.vars[k])) : String(opts.vars[k])) : m));
    const rows = [];
    for (const [r, row] of buttons.entries()) {
      const out = [];
      for (const [c, btn] of row.entries()) {
        const look = { text: sub(btn.text).slice(0, 64), ...(btn.style ? { style: btn.style } : {}), ...(btn.emoji ? { icon_custom_emoji_id: btn.emoji } : {}) };
        if (btn.check && opts.ownerId) out.push({ ...look, callback_data: `chk:${opts.ownerId}:${r}:${c}` });
        else if (btn.webApp) out.push(opts.inChannel ? { ...look, url: await this.messaging.appLink(startParamFromPath(btn.path)) } : { ...look, web_app: { url: this.telegram.webAppUrl(btn.path ?? '/') } });
        else {
          const url = sub(btn.url ?? base, true);
          out.push({ ...look, url: opts.deliveryId ? `${base}/api/r/${opts.deliveryId}?to=${encodeURIComponent(url)}` : url });
        }
      }
      rows.push(out);
    }
    return { inline_keyboard: rows };
  }

  /** Кнопка рассылки по координатам (для callback «Проверить подписку»). */
  async button(broadcastId: string, row: number, col: number): Promise<Button | null> {
    const b = await this.prisma.broadcast.findUnique({ where: { id: broadcastId }, select: { buttonsJson: true } });
    return parseJson<Buttons>(b?.buttonsJson, [])[row]?.[col] ?? null;
  }

  /** Публикация в каналы бота (сразу, без очереди). Возвращает результаты по каждому каналу. */
  async postToChannels(b: Broadcast) {
    const chats = parseJson<string[]>(b.targetChatsJson, []);
    const results: { chatId: string; ok: boolean; messageId?: number; error?: string; customEmojiDropped?: boolean }[] = [];
    for (const chatId of chats) {
      const r = await this.messaging.send(chatId, { html: b.text, mediaUrl: b.mediaUrl, mediaType: b.mediaType as MediaType | null, replyMarkup: await this.keyboard(b, null, true) });
      results.push(r.ok ? { chatId, ok: true, messageId: r.messageId, customEmojiDropped: r.customEmojiDropped } : { chatId, ok: false, error: r.description });
    }
    await this.prisma.broadcast.update({ where: { id: b.id }, data: { postsJson: JSON.stringify(results) } });
    return results;
  }

  /** Отправка одного сообщения рассылки. */
  async sendOne(b: Broadcast, chatId: string, deliveryId: string | null) {
    if (!this.telegram.enabled) return { ok: false as const, code: 0, description: 'bot disabled' };
    if (b.parseMode === 'MarkdownV2') {
      // Старые рассылки в MarkdownV2 — отправляем как есть.
      try {
        const m = await this.telegram.raw.sendMessage({ chat_id: chatId, text: b.text, parse_mode: 'MarkdownV2', reply_markup: (await this.keyboard(b, deliveryId)) as never });
        return { ok: true as const, messageId: m.message_id };
      } catch (err) {
        return TelegramService.describe(err);
      }
    }
    return this.messaging.send(chatId, { html: b.text, mediaUrl: b.mediaUrl, mediaType: b.mediaType as MediaType | null, replyMarkup: await this.keyboard(b, deliveryId) });
  }

  async testSend(broadcastId: string, chatId: string) {
    const b = await this.prisma.broadcast.findUniqueOrThrow({ where: { id: broadcastId } });
    return this.sendOne(b, chatId, null);
  }

  /** Запуск: материализуем получателей (батчами) и переводим в RUNNING / SCHEDULED. */
  async start(broadcastId: string) {
    const b = await this.prisma.broadcast.findUniqueOrThrow({ where: { id: broadcastId } });
    if (!['DRAFT', 'PAUSED', 'SCHEDULED'].includes(b.status)) throw Errors.notAllowed('Рассылка уже запущена или завершена');
    const scheduledLater = b.scheduledAt && b.scheduledAt > new Date();
    // Посты в каналы — сразу (запланированные — при старте по расписанию, см. tick).
    if (b.status === 'DRAFT' && !scheduledLater && parseJson<string[]>(b.targetChatsJson, []).length) await this.postToChannels(b);
    if (b.status === 'DRAFT' && !b.sendDm) {
      if (scheduledLater) return this.prisma.broadcast.update({ where: { id: broadcastId }, data: { status: 'SCHEDULED' } });
      return this.prisma.broadcast.update({ where: { id: broadcastId }, data: { status: 'DONE', startedAt: new Date(), finishedAt: new Date() } });
    }
    if (b.status === 'DRAFT') {
      const seg = SegmentSchema.parse(JSON.parse(b.segmentJson));
      const where = this.segmentWhere(seg);
      let cursor: string | undefined;
      let total = 0;
      for (;;) {
        const users = await this.prisma.user.findMany({ where, select: { id: true }, take: 1000, orderBy: { id: 'asc' }, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });
        if (!users.length) break;
        await this.prisma.broadcastDelivery.createMany({ data: users.map((u) => ({ broadcastId, userId: u.id })) });
        total += users.length;
        cursor = users[users.length - 1].id;
      }
      await this.prisma.broadcast.update({ where: { id: broadcastId }, data: { total } });
    }
    const scheduled = b.scheduledAt && b.scheduledAt > new Date();
    return this.prisma.broadcast.update({ where: { id: broadcastId }, data: { status: scheduled ? 'SCHEDULED' : 'RUNNING', startedAt: scheduled ? null : new Date() } });
  }

  async setStatus(broadcastId: string, status: 'PAUSED' | 'RUNNING' | 'CANCELLED') {
    return this.prisma.broadcast.update({ where: { id: broadcastId }, data: { status, ...(status === 'CANCELLED' ? { finishedAt: new Date() } : {}) } });
  }

  async tick() {
    if (this.busy || this.stopped || this.lifecycle.isShuttingDown || !this.telegram.enabled) return;
    this.busy = true;
    try {
      // Запланированные: сначала посты в каналы, затем личка (или сразу DONE, если только каналы).
      for (const s of await this.prisma.broadcast.findMany({ where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() } } })) {
        if (parseJson<string[]>(s.targetChatsJson, []).length && s.postsJson === '[]') await this.postToChannels(s);
        await this.prisma.broadcast.update({ where: { id: s.id }, data: s.sendDm ? { status: 'RUNNING', startedAt: new Date() } : { status: 'DONE', startedAt: new Date(), finishedAt: new Date() } });
      }
      const b = await this.prisma.broadcast.findFirst({ where: { status: 'RUNNING' }, orderBy: { startedAt: 'asc' } });
      if (!b) return;
      const { perSecond } = await this.settings.get('broadcast');
      const batch = await this.prisma.broadcastDelivery.findMany({ where: { broadcastId: b.id, status: 'QUEUED' }, include: { user: { select: { chatId: true, telegramId: true } } }, take: perSecond * 5 });
      if (!batch.length) {
        await this.prisma.broadcast.update({ where: { id: b.id }, data: { status: 'DONE', finishedAt: new Date() } });
        return;
      }
      const interval = Math.ceil(1000 / Math.max(1, perSecond));
      for (const d of batch) {
        if (this.stopped || this.lifecycle.isShuttingDown) break;
        const fresh = await this.prisma.broadcast.findUnique({ where: { id: b.id }, select: { status: true } });
        if (fresh?.status !== 'RUNNING') break;
        const started = Date.now();
        const res = await this.sendOne(b, d.user.chatId ?? d.user.telegramId, d.id);
        if (res.ok) {
          await this.prisma.$transaction([
            this.prisma.broadcastDelivery.update({ where: { id: d.id }, data: { status: 'SENT', messageId: res.messageId, sentAt: new Date(), attempts: { increment: 1 } } }),
            this.prisma.broadcast.update({ where: { id: b.id }, data: { sent: { increment: 1 }, delivered: { increment: 1 } } }),
          ]);
        } else if (res.code === 429) {
          await sleep(((res as { retryAfter?: number }).retryAfter ?? 3) * 1000);
          continue; // доставка остаётся QUEUED и повторится
        } else if (res.code === 403) {
          await this.prisma.$transaction([
            this.prisma.broadcastDelivery.update({ where: { id: d.id }, data: { status: 'BLOCKED', error: res.description.slice(0, 200), attempts: { increment: 1 } } }),
            this.prisma.broadcast.update({ where: { id: b.id }, data: { blocked: { increment: 1 } } }),
            this.prisma.user.update({ where: { id: d.userId }, data: { botBlocked: true } }),
          ]);
        } else if (d.attempts + 1 >= 3) {
          await this.prisma.$transaction([
            this.prisma.broadcastDelivery.update({ where: { id: d.id }, data: { status: 'FAILED', error: res.description.slice(0, 200), attempts: { increment: 1 } } }),
            this.prisma.broadcast.update({ where: { id: b.id }, data: { failed: { increment: 1 } } }),
          ]);
        } else {
          await this.prisma.broadcastDelivery.update({ where: { id: d.id }, data: { attempts: { increment: 1 }, error: res.description.slice(0, 200) } });
        }
        const spent = Date.now() - started;
        if (spent < interval) await sleep(interval - spent);
      }
    } catch (err) {
      this.logger.error({ msg: 'broadcast tick failed', error: String((err as Error)?.message ?? err) });
    } finally {
      this.busy = false;
    }
  }

  async click(deliveryId: string) {
    const d = await this.prisma.broadcastDelivery.findUnique({ where: { id: deliveryId } });
    if (!d) return;
    if (!d.clickedAt) {
      await this.prisma.$transaction([
        this.prisma.broadcastDelivery.update({ where: { id: d.id }, data: { clickedAt: new Date() } }),
        this.prisma.broadcast.update({ where: { id: d.broadcastId }, data: { clicks: { increment: 1 } } }),
      ]);
    }
  }
}
