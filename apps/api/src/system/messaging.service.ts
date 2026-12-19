import { Injectable, Logger } from '@nestjs/common';
import { InputFile } from 'grammy';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { sanitizeTgHtml, splitTgHtml, tgTextLength } from '@fw/shared';
import { TelegramService } from '../telegram/telegram.service';
import { SettingsService } from '../settings/settings.service';

export type MediaType = 'PHOTO' | 'VIDEO' | 'ANIMATION';
/** fileId — file_id медиа после отправки: дальше его можно слать по нему (анимации NFT, inline cached GIF). */
export type SendResult = { ok: true; messageId: number; customEmojiDropped: boolean; fileId?: string | null } | { ok: false; code: number; retryAfter?: number; description: string };

/** Ошибки Telegram, после которых стоит повторить без премиум-эмодзи. */
const EMOJI_ERROR = /custom emoji|can't parse entities|entities|ENTITY|EMOJI|icon|style|BUTTON/i;

/** Лимит подписи к медиа в Telegram. */
export const CAPTION_LIMIT = 1024;

/** Кнопки без премиум-эмодзи (icon_custom_emoji_id) — запасной вариант. Цвет оставляем. */
export function stripButtonIcons(markup: unknown): unknown {
  const kb = markup as { inline_keyboard?: Record<string, unknown>[][] } | undefined;
  if (!kb?.inline_keyboard) return markup;
  return { ...kb, inline_keyboard: kb.inline_keyboard.map((row) => row.map(({ icon_custom_emoji_id: _i, ...b }) => b)) };
}
const hasIcons = (markup: unknown) => JSON.stringify(markup ?? '').includes('icon_custom_emoji_id');

/** file_id отправленного медиа (для фото — самый большой размер). */
export function sentFileId(m: unknown): string | null {
  const x = (m ?? {}) as { animation?: { file_id: string }; video?: { file_id: string }; photo?: { file_id: string }[]; document?: { file_id: string } };
  return x.animation?.file_id ?? x.video?.file_id ?? x.photo?.[x.photo.length - 1]?.file_id ?? x.document?.file_id ?? null;
}

/**
 * Отправка сообщений с разметкой Telegram HTML: текст, фото, видео, GIF, кнопки.
 *
 * Условия Bot API (core.telegram.org/bots/api, «custom_emoji» и «icon_custom_emoji_id»):
 * премиум-эмодзи в тексте (<tg-emoji>) и на кнопках (icon_custom_emoji_id) бот может использовать, если
 *   1) у бота есть дополнительный юзернейм, купленный на Fragment, — тогда везде; или
 *   2) владелец бота — подписчик Telegram Premium, но только в сообщениях, которые бот шлёт сам
 *      в личные чаты, группы и супергруппы. Каналы в этот список НЕ входят.
 * Поэтому посты в канал с премиум-эмодзи публикуются инлайном (@бот → gw_<id> / bc_<id>):
 * сообщение уходит от Premium-аккаунта админа, и эмодзи видны. Прямая отправка от бота — запасной путь.
 * Если Telegram отклонил сообщение из-за эмодзи, оно уходит повторно с обычными эмодзи и без иконок на кнопках.
 *
 * Медиа: /uploads/… с диска загружается файлом (Colab без домена — Telegram не скачает по ссылке).
 * Подпись длиннее 1024: медиа уходит с короткой подписью (shortCaption) или без неё, полный текст — отдельным
 * сообщением с кнопками; медиа не теряется.
 */
@Injectable()
export class MessagingService {
  private readonly logger = new Logger(MessagingService.name);
  /** Предупреждение об откате на обычные эмодзи пишем в лог один раз за процесс. */
  private emojiWarned = false;

  constructor(
    private readonly telegram: TelegramService,
    private readonly settings: SettingsService,
  ) {}

  /** Абсолютный адрес медиа: загрузки (/uploads/…) отдаёт наш сервер. */
  mediaUrl(url: string): string {
    return url.startsWith('/') ? this.telegram.webAppUrl(url) : url;
  }

  /** Что передать в Telegram: локальный файл из uploads (если он есть на диске), иначе ссылку или file_id как есть. */
  mediaInput(url: string): string | InputFile {
    if (url.startsWith('/uploads/')) {
      const rel = url.replace(/^\/+/, '').split('?')[0];
      const path = join(this.telegram.env.DATA_DIR, rel);
      if (!rel.includes('..') && existsSync(path)) return new InputFile(path);
    }
    return this.mediaUrl(url);
  }

  /**
   * Ссылка, открывающая Mini App с параметром (работает и в каналах, где web_app-кнопки запрещены):
   * t.me/<bot>/<короткое имя>?startapp=… или t.me/<bot>?startapp=… (главное Mini App бота).
   */
  async appLink(startParam = ''): Promise<string> {
    const { miniAppShortName } = await this.settings.get('branding');
    const bot = this.telegram.username ?? 'bot';
    const base = miniAppShortName ? `https://t.me/${bot}/${miniAppShortName}` : `https://t.me/${bot}`;
    return startParam ? `${base}?startapp=${encodeURIComponent(startParam)}` : miniAppShortName ? base : `${base}?startapp`;
  }

  async send(
    chatId: string | number,
    opts: { html: string; mediaUrl?: string | null; mediaType?: MediaType | null; replyMarkup?: unknown; silent?: boolean; shortCaption?: string | null; width?: number; height?: number; duration?: number },
  ): Promise<SendResult> {
    if (!this.telegram.enabled) return { ok: false, code: 0, description: 'bot disabled' };
    const full = sanitizeTgHtml(opts.html);
    const clean = (html: string, customEmoji: boolean) => (customEmoji ? sanitizeTgHtml(html) : sanitizeTgHtml(html, { customEmoji: false }));
    // Медиа уже ушло (длинный пост: анимация отправлена, упал текст) — повтор без эмодзи шлёт только текст, без дубля медиа.
    let sentText = 0;
    let lastTextId = 0;
    let sentMedia: { messageId: number; fileId: string | null } | null = null;
    const attempt = async (customEmoji: boolean): Promise<{ messageId: number; fileId: string | null }> => {
      const html = clean(opts.html, customEmoji);
      const markup = customEmoji ? opts.replyMarkup : stripButtonIcons(opts.replyMarkup);
      const common = { chat_id: chatId, parse_mode: 'HTML' as const, disable_notification: opts.silent };
      const text = async () => {
        const parts = splitTgHtml(html);
        while (sentText < parts.length) {
          const message = await this.telegram.raw.sendMessage({
            ...common, reply_markup: (sentText === parts.length - 1 ? markup : undefined) as never,
            text: parts[sentText] || '\u200b', link_preview_options: { is_disabled: true },
          });
          lastTextId = message.message_id;
          sentText++;
        }
        return lastTextId;
      };
      if (!opts.mediaUrl || !opts.mediaType) return { messageId: await text(), fileId: null };
      const fits = tgTextLength(html) <= CAPTION_LIMIT;
      const sendMedia = async () => {
        const short = fits ? html : opts.shortCaption ? clean(opts.shortCaption, customEmoji) : '';
        const media = this.mediaInput(opts.mediaUrl!) as never;
        const base = { ...common, caption: short && tgTextLength(short) <= CAPTION_LIMIT ? short : undefined, reply_markup: (fits ? markup : undefined) as never };
        const m =
          opts.mediaType === 'PHOTO'
            ? await this.telegram.raw.sendPhoto({ ...base, photo: media })
            : opts.mediaType === 'VIDEO'
              ? await this.telegram.raw.sendVideo({ ...base, video: media })
              : await this.telegram.raw.sendAnimation({ ...base, animation: media, width: opts.width, height: opts.height, duration: opts.duration });
        return { messageId: m.message_id, fileId: sentFileId(m) };
      };
      const done = sentMedia ?? (sentMedia = await sendMedia());
      if (fits) return done;
      return { messageId: await text(), fileId: done.fileId };
    };
    try {
      const r = await attempt(true);
      return { ok: true, messageId: r.messageId, customEmojiDropped: false, fileId: r.fileId };
    } catch (err) {
      const d = TelegramService.describe(err);
      const emojiInText = full.includes('<tg-emoji') || (opts.shortCaption ?? '').includes('<tg-emoji');
      if (d.code === 400 && (emojiInText || hasIcons(opts.replyMarkup)) && EMOJI_ERROR.test(d.description)) {
        if (!this.emojiWarned) {
          this.emojiWarned = true;
          this.logger.warn({ msg: 'custom emoji rejected by Telegram, falling back to plain emoji (see conditions above)', chatId: String(chatId), error: d.description });
        }
        try {
          const r = await attempt(false);
          return { ok: true, messageId: r.messageId, customEmojiDropped: true, fileId: r.fileId };
        } catch (err2) {
          return TelegramService.describe(err2);
        }
      }
      return d;
    }
  }
}
