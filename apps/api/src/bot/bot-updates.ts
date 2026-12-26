import type { Logger } from '@nestjs/common';
import type { TelegramService } from '../telegram/telegram.service';
import { TelegramService as Tg } from '../telegram/telegram.service';
import { KeyedMutex } from '../common/mutex';
import { sleep } from '../common/util';

/** Одни и те же типы апдейтов для webhook и polling. */
export const ALLOWED_UPDATES = ['message', 'callback_query', 'pre_checkout_query', 'chat_member', 'my_chat_member', 'inline_query', 'chosen_inline_result'] as const;

export type UpdatesMode = 'connecting' | 'webhook' | 'polling' | 'off';
interface Update {
  update_id: number;
  [kind: string]: unknown;
}

/** Как часто сверять webhook с Telegram. BOT_CHECK_MS — только для тестов. */
const CHECK_MS = Number(process.env.BOT_CHECK_MS) || 30_000;
const POLL_SEC = 25;
const MAX_IN_FLIGHT = 50;

/**
 * Доставка апдейтов. Держит webhook рабочим: повторяет setWebhook, пока он не пройдёт, и раз в 30 секунд сверяет
 * его с Telegram. Если Telegram не может достучаться до домена, снимает webhook и забирает апдейты сам
 * (getUpdates) до следующего перезапуска — иначе бот молчал бы при живом контейнере.
 */
export class BotUpdates {
  mode: UpdatesMode = 'connecting';
  lastError: string | null = null;
  lastUpdateAt: number | null = null;
  private stopped = false;
  private readonly abort = new AbortController();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly perUser = new KeyedMutex();
  private polling: Promise<void> | null = null;

  constructor(
    private readonly telegram: TelegramService,
    private readonly logger: Logger,
    private readonly handle: (update: Update) => Promise<void>,
  ) {}

  /** Webhook принял апдейт — доставка работает. */
  received() {
    this.lastUpdateAt = Date.now();
  }

  async run(target: 'polling' | { url: string; secret: string }) {
    await this.telegram.whenReady();
    if (this.stopped) return;
    if (target === 'polling' || !(await this.setWebhook(target))) return this.startPolling();
    this.mode = 'webhook';
    await this.watchWebhook(target);
  }

  async stop() {
    this.stopped = true;
    this.abort.abort();
    await this.polling;
    await Promise.race([Promise.allSettled([...this.inFlight]), sleep(5000)]);
  }

  private pause(ms: number) {
    return new Promise<void>((resolve) => {
      if (this.stopped) return resolve();
      const done = () => {
        clearTimeout(t);
        this.abort.signal.removeEventListener('abort', done);
        resolve();
      };
      const t = setTimeout(done, ms);
      this.abort.signal.addEventListener('abort', done);
    });
  }

  /** false — Telegram отверг адрес (домен, сертификат), повторять бесполезно. */
  private async setWebhook({ url, secret }: { url: string; secret: string }): Promise<boolean> {
    let rejected = 0;
    for (let attempt = 0; !this.stopped; attempt++) {
      try {
        await this.telegram.raw.setWebhook({ url, secret_token: secret, allowed_updates: ALLOWED_UPDATES as never, max_connections: 40 });
        this.lastError = null;
        this.logger.log({ msg: 'webhook set', url });
        return true;
      } catch (err) {
        const e = Tg.describe(err);
        this.lastError = `setWebhook: ${e.description}`;
        this.logger.error({ msg: 'setWebhook failed, will retry', attempt: attempt + 1, code: e.code, error: e.description });
        if (e.code === 400 && ++rejected >= 3) return false;
        await this.pause(Math.max((e.retryAfter ?? 0) * 1000, Math.min(30_000, 1000 * 2 ** attempt)));
      }
    }
    return true;
  }

  private async watchWebhook(target: { url: string; secret: string }) {
    let knownError: number | null = null; // last_error_date по часам Telegram: старые ошибки не считаются
    let checkedAt = Date.now();
    let failures = 0;
    while (!this.stopped) {
      let info;
      try {
        info = await this.telegram.raw.getWebhookInfo();
      } catch (err) {
        this.logger.warn({ msg: 'getWebhookInfo failed', error: Tg.describe(err).description });
        await this.pause(CHECK_MS);
        continue;
      }
      const errorDate = info.last_error_date ?? 0;
      const receivedSince = this.lastUpdateAt !== null && this.lastUpdateAt >= checkedAt;
      checkedAt = Date.now();
      if (info.url !== target.url) {
        this.logger.error({ msg: 'webhook was changed outside this app (is another copy of the bot running with the same token?), setting it again', url: info.url });
        if (!(await this.setWebhook(target))) return this.startPolling();
      } else if (knownError === null || receivedSince) {
        knownError = errorDate;
        failures = 0;
        this.lastError = null;
      } else if (info.pending_update_count > 0 && errorDate > knownError) {
        failures++;
        this.lastError = `webhook: ${info.last_error_message ?? 'доставка не удалась'}`;
        this.logger.error({ msg: 'Telegram cannot deliver webhook', error: info.last_error_message, pending: info.pending_update_count, failures });
        if (failures >= 2) {
          this.logger.warn({ msg: 'switching to getUpdates until restart: webhook is unreachable from Telegram' });
          return this.startPolling();
        }
        // Чаще всего лечится повторной установкой (например, секрет webhook поменяла другая копия).
        if (!(await this.setWebhook(target))) return this.startPolling();
      }
      await this.pause(CHECK_MS);
    }
  }

  private startPolling() {
    this.mode = 'polling';
    return (this.polling = this.poll());
  }

  private async poll() {
    let offset: number | undefined;
    let hasWebhook = true;
    let errors = 0;
    while (!this.stopped) {
      try {
        if (hasWebhook) {
          await this.telegram.raw.deleteWebhook({ drop_pending_updates: false });
          hasWebhook = false;
          this.logger.log({ msg: 'polling started', username: this.telegram.username });
        }
        const updates = (await this.telegram.raw.getUpdates({ offset, timeout: POLL_SEC, allowed_updates: ALLOWED_UPDATES as never }, this.abort.signal as never)) as unknown as Update[];
        errors = 0;
        this.lastError = null;
        for (const u of updates) {
          offset = u.update_id + 1;
          this.received();
          this.dispatch(u);
        }
        while (this.inFlight.size >= MAX_IN_FLIGHT && !this.stopped) await Promise.race(this.inFlight);
      } catch (err) {
        if (this.stopped) break;
        const e = Tg.describe(err);
        this.lastError = `getUpdates: ${e.description}`;
        // 409: webhook поставила другая копия, либо старый контейнер ещё не остановился.
        if (e.code === 409) hasWebhook = true;
        this.logger.error({ msg: 'getUpdates failed, will retry', code: e.code, error: e.description });
        await this.pause(Math.max((e.retryAfter ?? 0) * 1000, Math.min(15_000, 1000 * 2 ** errors++)));
      }
    }
    // Подтверждаем полученное, чтобы новый процесс не обработал те же апдейты ещё раз.
    if (offset !== undefined) await this.telegram.raw.getUpdates({ offset, limit: 1, timeout: 0 }).catch(() => undefined);
  }

  /** Разные игроки — параллельно, один игрок — по порядку (кнопки капчи). */
  private dispatch(u: Update) {
    const from = Object.values(u).map((v) => (v as { from?: { id?: number } } | null)?.from?.id).find(Boolean);
    const work: Promise<void> = this.perUser.run(String(from ?? u.update_id), () => this.handle(u)).finally(() => this.inFlight.delete(work));
    this.inFlight.add(work);
  }
}
