import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Bot, GrammyError, HttpError, InlineKeyboard } from 'grammy';
import { sleep } from '../common/util';
import { loadEnv } from '../config/env';

/**
 * Клиент Bot API (grammY). Один экземпляр Bot на процесс: его используют
 * обработчики апдейтов (BotModule), платежи, ОП, уведомления и рассылки.
 * Вызовы методов Bot API идут через bot.api.raw с объектами параметров,
 * чтобы не зависеть от позиционных сигнатур между версиями grammY.
 */
/** Методы, которые законно идут долго: загрузка файлов и ожидание апдейтов. */
const SLOW_METHODS = /^(getUpdates|setWebhook|send(Photo|Document|Video|Animation|MediaGroup|Audio|Voice|Sticker)|editMessageMedia)$/;
const CALL_TIMEOUT_MS = 20_000;

@Injectable()
export class TelegramService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(TelegramService.name);
  readonly env = loadEnv();
  readonly bot: Bot | null = this.env.BOT_TOKEN ? new Bot(this.env.BOT_TOKEN, { client: { timeoutSeconds: 300 } }) : null;
  username: string | undefined = this.env.BOT_USERNAME;

  /** Почему бот ещё не готов (для админки и логов). */
  initError: string | null = null;
  private ready: Promise<void> | null = null;
  private stopped = false;

  constructor() {
    this.bot?.api.config.use(async (prev, method, payload, signal) => {
      // Зависший вызов не должен минутами держать обработку апдейтов.
      const limit = SLOW_METHODS.test(method) ? undefined : AbortSignal.timeout(CALL_TIMEOUT_MS);
      const given = signal as unknown as AbortSignal | undefined;
      const res = await prev(method, payload, (limit && given ? AbortSignal.any([limit, given]) : (limit ?? given)) as typeof signal);
      // После простоя приходят старые нажатия: «часики» закрыть уже нельзя, но саму кнопку обработать нужно.
      if (!res.ok && method === 'answerCallbackQuery' && /query is too old|query ID is invalid/i.test(res.description)) return { ok: true, result: true as never };
      return res;
    });
    // Наплыв /start упирается в лимит Telegram (около 30 сообщений в секунду): короткую паузу выдерживаем и повторяем,
    // иначе игрок не получил бы капчу. Долгую (рассылки) обрабатывает вызывающий код.
    this.bot?.api.config.use(async (prev, method, payload, signal) => {
      for (let attempt = 0; ; attempt++) {
        const res = await prev(method, payload, signal);
        const wait = !res.ok && res.error_code === 429 ? res.parameters?.retry_after : undefined;
        if (!wait || wait > 5 || attempt === 2) return res;
        await sleep(wait * 1000);
      }
    });
  }

  async onModuleInit() {
    if (!this.bot) {
      this.logger.warn({ msg: 'BOT_TOKEN not set: bot features disabled' });
      return;
    }
    // Telegram бывает недоступен при старте. Ждём недолго, дальше подключаемся в фоне: HTTP-сервер обязан подняться.
    await Promise.race([this.whenReady(), sleep(5000)]);
  }

  onApplicationShutdown() {
    this.stopped = true;
  }

  /** Дождаться, пока Telegram ответит на getMe. Без этого бот не может обработать ни одного апдейта. */
  whenReady(): Promise<void> {
    return (this.ready ??= this.connect());
  }

  get isReady() {
    return Boolean(this.bot?.isInited());
  }

  private async connect() {
    const bot = this.bot;
    for (let attempt = 0; bot && !bot.isInited() && !this.stopped; attempt++) {
      try {
        bot.botInfo = await bot.api.getMe();
        this.username = bot.botInfo.username;
        this.initError = null;
        this.logger.log({ msg: 'bot initialised', username: this.username });
      } catch (err) {
        const e = TelegramService.describe(err);
        this.initError = e.code === 401 || e.code === 404 ? 'Telegram не принял BOT_TOKEN — проверьте токен' : `Нет связи с api.telegram.org: ${e.description}`;
        this.logger.error({ msg: 'bot init failed, will retry', attempt: attempt + 1, code: e.code, error: e.description });
        await sleep(Math.min(30_000, 1000 * 2 ** attempt));
      }
    }
  }

  get enabled() {
    return Boolean(this.bot);
  }

  get raw() {
    if (!this.bot) throw new Error('Bot is not configured');
    return this.bot.api.raw;
  }

  webAppUrl(path = ''): string {
    return `${(this.env.WEBAPP_URL ?? 'http://localhost:5173').replace(/\/$/, '')}${path}`;
  }

  refLink(refCode: string): string {
    return `https://t.me/${this.username ?? 'bot'}?startapp=ref_${refCode}`;
  }

  openAppKeyboard(text: string) {
    return new InlineKeyboard().webApp(text, this.webAppUrl('/'));
  }

  /** Сообщение пользователю. Возвращает код результата (для рассылок и пометки 403). */
  async send(
    chatId: string | number,
    text: string,
    extra: { parse_mode?: 'HTML' | 'MarkdownV2'; reply_markup?: unknown; disable_notification?: boolean } = {},
  ): Promise<{ ok: true; messageId: number } | { ok: false; code: number; retryAfter?: number; description: string }> {
    if (!this.bot) return { ok: false, code: 0, description: 'bot disabled' };
    try {
      const msg = await this.raw.sendMessage({
        chat_id: chatId,
        text,
        parse_mode: extra.parse_mode,
        reply_markup: extra.reply_markup as never,
        disable_notification: extra.disable_notification,
        link_preview_options: { is_disabled: true },
      });
      return { ok: true, messageId: msg.message_id };
    } catch (err) {
      return TelegramService.describe(err);
    }
  }

  static describe(err: unknown): { ok: false; code: number; retryAfter?: number; description: string } {
    // instanceof может не сработать при нескольких копиях grammy в node_modules — читаем поля и текст.
    const any = err as { error_code?: number; description?: string; parameters?: { retry_after?: number }; message?: string };
    if (err instanceof GrammyError || (typeof any?.error_code === 'number' && typeof any?.description === 'string')) {
      return {
        ok: false,
        code: any.error_code!,
        retryAfter: any.parameters?.retry_after,
        description: any.description!,
      };
    }
    if (err instanceof HttpError) return { ok: false, code: -1, description: String(err.message) };
    const msg = String(any?.message ?? err ?? '');
    // "Call to 'sendPhoto' failed! (400: Bad Request: chat not found)"
    const m = msg.match(/\((\d+):\s*([^)]+)\)\s*$/);
    if (m) return { ok: false, code: Number(m[1]), description: m[2].trim() };
    return { ok: false, code: -2, description: msg };
  }

  /** Чат недоступен: пользователь заблокировал бота, удалил диалог или chat_id невалиден. */
  static isChatUnavailable(err: unknown): boolean {
    const d = TelegramService.describe(err);
    if (d.code === 403) return true;
    return /chat not found|bot was blocked|user is deactivated|peer_id_invalid|forbidden: bot was blocked/i.test(d.description);
  }
}
