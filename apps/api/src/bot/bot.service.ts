import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, ServiceUnavailableException } from '@nestjs/common';
import { InlineKeyboard, InputFile, type Context } from 'grammy';
import type { User } from '@prisma/client';
import { TelegramService } from '../telegram/telegram.service';
import { PrismaService } from '../prisma/prisma.service';
import { PlayerService } from '../game/player.service';
import { CaptchaService } from '../captcha/captcha.service';
import { svgToPng } from '../captcha/captcha-render';
import { PaymentsService } from '../payments/payments.service';
import { ChannelsService } from '../channels/channels.service';
import { SettingsService } from '../settings/settings.service';
import { KvService } from '../common/kv.service';
import { AppError } from '../common/errors';
import { fill, formatWait, sleep } from '../common/util';
import { resolveAdmin } from '../admin/admin-auth';
import { ChatsService } from '../channels/chats.service';
import { EmojiService } from '../system/emoji.service';
import { BroadcastService } from './broadcast.service';
import { MessagingService } from '../system/messaging.service';
import { AdminBotService } from './admin-bot.service';
import { WelcomeService } from './welcome.service';
import { BotUpdates } from './bot-updates';
import { LifecycleService } from '../common/lifecycle.service';

const BOT_CAPTCHA_KEY = (userId: string) => `capbot:${userId}`;

/**
 * Обработчики апдейтов бота. Доступ к Mini App выдаётся только после капчи:
 * кнопка web_app в сообщении и персональная кнопка меню чата (setChatMenuButton)
 * появляются лишь после успеха. Сервер дополнительно проверяет капчу в API.
 */
@Injectable()
export class BotService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BotService.name);
  private readonly updates: BotUpdates;

  constructor(
    private readonly telegram: TelegramService,
    private readonly prisma: PrismaService,
    private readonly player: PlayerService,
    private readonly captcha: CaptchaService,
    private readonly payments: PaymentsService,
    private readonly channels: ChannelsService,
    private readonly settings: SettingsService,
    private readonly kv: KvService,
    private readonly chats: ChatsService,
    private readonly emoji: EmojiService,
    private readonly broadcasts: BroadcastService,
    private readonly adminBot: AdminBotService,
    private readonly messaging: MessagingService,
    private readonly welcomeSvc: WelcomeService,
    private readonly lifecycle: LifecycleService,
  ) {
    this.updates = new BotUpdates(telegram, this.logger, (u) => this.process(u));
  }

  onApplicationBootstrap() {
    if (!this.telegram.bot) {
      this.updates.mode = 'off';
      return;
    }
    this.register();
    // В фоне: связь с Telegram не должна задерживать запуск HTTP-сервера.
    const target = this.updatesTarget();
    if (target) void this.updates.run(target).catch((err) => this.logger.error({ msg: 'bot updates stopped', error: String(err) }));
    void this.setupCommands();
  }

  private updatesTarget(): 'polling' | { url: string; secret: string } | null {
    const env = this.telegram.env;
    const https = env.WEBAPP_URL?.startsWith('https://');
    if (env.BOT_MODE === 'polling') {
      if (!https) this.logger.warn({ msg: 'polling mode without https WEBAPP_URL: Mini App and web admin are unavailable in Telegram; admin bot (/admin) works. Set TUNNEL=1 in scripts/colab/start.sh for a cloudflared https URL' });
      return 'polling';
    }
    if (!env.WEBHOOK_AUTO_SET || !https || !env.WEBHOOK_SECRET) {
      this.updates.mode = env.WEBHOOK_AUTO_SET ? 'off' : 'webhook';
      this.logger.warn({ msg: 'webhook auto-set skipped (needs WEBHOOK_AUTO_SET=true, https WEBAPP_URL and WEBHOOK_SECRET): the bot stays silent unless the webhook is set manually' });
      return null;
    }
    return { url: `${env.WEBAPP_URL!.replace(/\/$/, '')}/bot/webhook`, secret: env.WEBHOOK_SECRET };
  }

  /** Меню команд: общее и отдельное для админов (с /admin). */
  private async setupCommands() {
    await this.telegram.whenReady();
    const set = (params: Parameters<TelegramService['raw']['setMyCommands']>[0]) =>
      this.telegram.raw.setMyCommands(params).catch((err) => this.logger.warn({ msg: 'setMyCommands failed', scope: params.scope, error: TelegramService.describe(err).description }));
    const start = { command: 'start', description: 'Начать' };
    await set({ commands: [start] });
    const admins = await this.prisma.adminUser.findMany({ where: { enabled: true } }).catch(() => []);
    // Админ, ещё не писавший боту, даёт «chat not found» — остальным это мешать не должно.
    for (const a of admins) {
      await set({ commands: [{ command: 'admin', description: 'Админ-панель' }, start, { command: 'cancel', description: 'Отменить действие' }], scope: { type: 'chat', chat_id: Number(a.telegramId) } });
    }
  }

  async onApplicationShutdown() {
    await this.updates.stop();
  }

  /** Состояние для /health и админки. */
  get status() {
    const { mode, lastError, lastUpdateAt } = this.updates;
    return { ready: this.telegram.isReady, updates: mode, lastUpdateAt: lastUpdateAt ? new Date(lastUpdateAt).toISOString() : null, error: this.telegram.initError ?? lastError };
  }

  /** Апдейт из webhook. */
  async handleUpdate(update: unknown) {
    if (!this.telegram.bot) return;
    // Бот ещё не подключился: 503 — Telegram пришлёт апдейт снова. Ответ 200 потерял бы его.
    if (!this.telegram.isReady) throw new ServiceUnavailableException();
    this.updates.received();
    // Telegram держит не больше 40 запросов: медленные обработчики не должны занять их все и остановить бота.
    await Promise.race([this.lifecycle.track(this.process(update)), sleep(10_000)]);
  }

  /** Обработать апдейт. Ошибки остаются в логах: повторная доставка того же апдейта их не исправит. */
  private async process(update: unknown): Promise<void> {
    try {
      await this.telegram.bot!.handleUpdate(update as never);
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      // chat not found / blocked — штатная ситуация (пользователь закрыл диалог), не error.
      if (/chat not found|bot was blocked|user is deactivated|peer_id_invalid/i.test(msg)) this.logger.warn({ msg: 'update skipped: chat unavailable', error: msg });
      else this.logger.error({ msg: 'update failed', error: msg });
    }
  }

  private register() {
    const bot = this.telegram.bot!;
    // Админка в боте и инлайн-режим — первыми: их кнопки и шаги мастеров не должны перехватываться ниже.
    this.adminBot.register(bot);

    bot.command('start', (ctx) => this.onStart(ctx));

    // /admin — кнопка админ-панели в виде Mini App. Только для белого списка;
    // остальным бот не отвечает вообще (команда не раскрывает, что админка существует).
    bot.command('admin', async (ctx) => {
      if (!ctx.from || ctx.chat?.type !== 'private') return;
      const admin = await resolveAdmin(this.prisma, String(ctx.from.id));
      if (!admin) return;
      const url = this.telegram.webAppUrl('/admin/');
      if (!url.startsWith('https://')) {
        await ctx.reply(`Админ-панель: ${url}\n(кнопка Mini App работает только с HTTPS-адресом WEBAPP_URL)`);
        return;
      }
      await ctx.reply('Админ-панель. Вход без пароля — по вашему аккаунту Telegram.\nСовет: пришлите мне сообщение с премиум-эмодзи — добавлю их в редактор.', {
        reply_markup: new InlineKeyboard().webApp('Открыть админку', url),
      });
    });

    bot.on('pre_checkout_query', async (ctx) => {
      await this.payments.preCheckout(ctx.preCheckoutQuery);
    });

    bot.on('message:successful_payment', async (ctx) => {
      const sp = ctx.message.successful_payment;
      const payment = await this.payments.onSuccessfulPayment(ctx.from.id, sp);
      if (payment) {
        const what = sp.invoice_payload.startsWith('t_') ? 'подарок добавлен в копилку' : sp.invoice_payload.startsWith('c_') ? 'звёзды на балансе' : 'прокруты начислены';
        await ctx.reply(fill(await this.settings.text('bot.paymentOk'), { what }), { reply_markup: this.telegram.openAppKeyboard(await this.settings.text('bot.openApp')) });
      }
    });

    bot.on('callback_query:data', async (ctx) => {
      const data = ctx.callbackQuery.data;
      if (data.startsWith('cap:')) return this.onCaptchaButton(ctx, data.slice(4));
      if (data.startsWith('chk:')) return this.onCheckButton(ctx, data);
      await ctx.answerCallbackQuery();
    });

    bot.on('chat_member', async (ctx) => {
      const upd = ctx.chatMember;
      const chat = upd.chat as { id: number; username?: string };
      await this.channels.onChatMemberUpdate(String(chat.id), chat.username, String(upd.new_chat_member.user.id), upd.new_chat_member.status);
    });

    bot.on('my_chat_member', async (ctx) => {
      const upd = ctx.myChatMember;
      const status = upd.new_chat_member.status;
      if (upd.chat.type === 'private') {
        await this.prisma.user.updateMany({ where: { telegramId: String(upd.chat.id) }, data: { botBlocked: status === 'kicked' } });
        return;
      }
      // Каналы и группы бота — для выбора в админке (публикации, условия подписки).
      await this.chats.upsert(upd.chat as { id: number; title?: string; username?: string; type: string }, upd.new_chat_member as { status: string }).catch((err) => this.logger.warn({ msg: 'chat upsert failed', error: String(err) }));
      const chat = upd.chat as { id: number; username?: string };
      const ch = await this.prisma.requiredChannel.findFirst({ where: { OR: [{ chatId: String(chat.id) }, ...(chat.username ? [{ chatId: `@${chat.username}` }] : [])] } });
      if (!ch) return;
      if (status !== 'administrator') await this.channels.markNoAccess(ch, `статус бота: ${status}`);
      else await this.prisma.requiredChannel.update({ where: { id: ch.id }, data: { botHasAccess: true, accessCheckedAt: new Date() } });
    });

    // Админ присылает сообщение с премиум-эмодзи → эмодзи попадают в библиотеку редактора.
    bot.on('message', async (ctx, next) => {
      if (ctx.chat.type !== 'private' || !ctx.from) return next();
      const m = ctx.message as { text?: string; entities?: { type: string; custom_emoji_id?: string }[]; caption_entities?: { type: string; custom_emoji_id?: string }[]; sticker?: { custom_emoji_id?: string; set_name?: string; type?: string } };
      const ids = [...(m.entities ?? []), ...(m.caption_entities ?? [])].filter((e) => e.type === 'custom_emoji' && e.custom_emoji_id).map((e) => e.custom_emoji_id!);
      const pack = m.sticker?.type === 'custom_emoji' ? m.sticker.set_name : undefined;
      const links = /t\.me\/addemoji\//.test(m.text ?? '');
      if (!ids.length && !pack && !links) return next();
      const admin = await resolveAdmin(this.prisma, String(ctx.from.id));
      if (!admin) return next();
      const r = await this.emoji.add([...ids, m.text ?? '', pack ? `https://t.me/addemoji/${pack}` : ''].join(' '), admin.telegramId);
      const parts = [r.addedIds ? `эмодзи: ${r.addedIds}` : '', r.addedPacks.length ? `паки: ${r.addedPacks.join(', ')}` : ''].filter(Boolean);
      await ctx.reply(parts.length ? `Добавил в редактор — ${parts.join('; ')}. Они уже есть в окне «Премиум-эмодзи».` : 'Не нашёл премиум-эмодзи в сообщении.');
    });

    // Игрок разрешил боту писать ему из Mini App — теперь до него доходят уведомления и рассылки.
    bot.on('message:write_access_allowed', async (ctx) => {
      if (ctx.chat.type !== 'private') return;
      await this.prisma.user.updateMany({ where: { telegramId: String(ctx.from.id) }, data: { chatId: String(ctx.chat.id), botStarted: true, botBlocked: false } });
    });

    bot.on('message:text', async (ctx) => {
      if (ctx.chat.type !== 'private') return;
      const user = await this.prisma.user.findUnique({ where: { telegramId: String(ctx.from.id) } });
      if (!user) return this.onStart(ctx);
      const token = await this.kv.get(BOT_CAPTCHA_KEY(user.id));
      if (token) return this.checkAnswer(ctx, user, token, ctx.message.text);
      if (!user.captchaPassedAt) return this.sendCaptcha(ctx, user);
      await this.welcomeSvc.send(ctx.chat.id, user);
    });
  }

  /**
   * «Проверить подписку» из рассылки или поста в канале: бот проверяет подписку на канал из кнопки
   * и разово начисляет прокруты (одна награда на игрока и кнопку-канал).
   */
  private async onCheckButton(ctx: Context, data: string) {
    const [, broadcastId, r, c] = data.split(':');
    const btn = await this.broadcasts.button(broadcastId, Number(r), Number(c));
    const from = ctx.from;
    if (!btn?.check || !from) return ctx.answerCallbackQuery();
    const member = await this.channels.isMemberOfChat(btn.check.chatId, String(from.id), true);
    if (member === null) return ctx.answerCallbackQuery({ text: 'Не получилось проверить подписку. Попробуйте чуть позже.', show_alert: true });
    if (!member) return ctx.answerCallbackQuery({ text: 'Подписка не найдена. Подпишитесь на канал и нажмите ещё раз.', show_alert: true });
    if (!btn.check.spins) return ctx.answerCallbackQuery({ text: 'Подписка подтверждена — спасибо!', show_alert: true });
    const user = await this.prisma.user.findUnique({ where: { telegramId: String(from.id) } });
    if (!user || !user.captchaPassedAt || user.status === 'BANNED') {
      return ctx.answerCallbackQuery({ text: 'Подписка есть! Чтобы получить прокрут, откройте бота, пройдите короткую проверку и нажмите кнопку ещё раз.', show_alert: true, url: `https://t.me/${this.telegram.username}?start=sub` });
    }
    const key = `${broadcastId}:${btn.check.chatId}`;
    try {
      await this.prisma.$transaction([
        this.prisma.buttonReward.create({ data: { key, userId: user.id, spins: btn.check.spins } }),
        this.prisma.user.update({ where: { id: user.id }, data: { spinsBalance: { increment: btn.check.spins } } }),
      ]);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') return ctx.answerCallbackQuery({ text: 'Награда за эту подписку уже получена.', show_alert: true });
      throw err;
    }
    const n = btn.check.spins;
    return ctx.answerCallbackQuery({ text: `Подписка подтверждена: +${n} ${n === 1 ? 'прокрут' : n < 5 ? 'прокрута' : 'прокрутов'}! Откройте колесо.`, show_alert: true });
  }

  private async onStart(ctx: Context) {
    if (!ctx.from || ctx.chat?.type !== 'private') return;
    const payload = ctx.message?.text?.split(' ')[1];
    const { user } = await this.player.ensureUser(ctx.from, { startParam: payload, chatId: String(ctx.chat.id), viaBot: true });
    if (user.status === 'BANNED') {
      await ctx.reply('Доступ ограничен.');
      return;
    }
    const maintenance = await this.settings.get('maintenance');
    if (maintenance.enabled) {
      await ctx.reply(maintenance.message);
      return;
    }
    if (user.captchaPassedAt) {
      await this.grantAccess(ctx, user, false);
      return;
    }
    await this.messaging.send(ctx.chat.id, { html: await this.settings.text('bot.welcome') });
    await this.sendCaptcha(ctx, user);
  }

  private async sendCaptcha(ctx: Context, user: User) {
    try {
      const issued = await this.captcha.issue(user, 'ONBOARDING', 'BOT');
      await this.kv.set(BOT_CAPTCHA_KEY(user.id), issued.token, Math.ceil((issued.captcha.expiresAt.getTime() - Date.now()) / 1000));
      await this.kv.del(`capbot:seq:${user.id}`);
      const caption = fill(await this.settings.text('bot.captchaPrompt'), { attempts: issued.captcha.attemptsLeft });
      const png = issued.generated?.image ? await svgToPng(issued.generated.image) : null;
      let keyboard: InlineKeyboard | undefined;
      if (issued.generated?.buttons) {
        keyboard = new InlineKeyboard();
        for (const b of issued.generated.buttons) keyboard.text(b.label, `cap:${b.id}`);
      }
      const text = `${issued.generated?.question ?? ''}\n${caption}`.trim();
      if (png) {
        try {
          await ctx.replyWithPhoto(new InputFile(png, 'captcha.png'), { caption: text, reply_markup: keyboard });
          return;
        } catch (err) {
          if (TelegramService.isChatUnavailable(err)) {
            await this.prisma.user.update({ where: { id: user.id }, data: { botBlocked: true } });
            this.logger.warn({ msg: 'captcha delivery skipped: chat unavailable', userId: user.id, error: TelegramService.describe(err).description });
            return;
          }
          const failure = TelegramService.describe(err);
          this.logger.warn({ msg: 'captcha photo failed; retrying as text', userId: user.id, code: failure.code, error: failure.description });
          try {
            await ctx.reply(text, { reply_markup: keyboard });
            return;
          } catch (fallbackErr) {
            if (TelegramService.isChatUnavailable(fallbackErr)) {
              await this.prisma.user.update({ where: { id: user.id }, data: { botBlocked: true } });
              this.logger.warn({ msg: 'captcha delivery skipped: chat unavailable', userId: user.id, error: TelegramService.describe(fallbackErr).description });
              return;
            }
            throw fallbackErr;
          }
        }
      }
      try {
        await ctx.reply(`${text}\n(картинка недоступна — нажмите /start ещё раз)`, { reply_markup: keyboard });
      } catch (err) {
        if (TelegramService.isChatUnavailable(err)) {
          await this.prisma.user.update({ where: { id: user.id }, data: { botBlocked: true } });
          this.logger.warn({ msg: 'captcha delivery skipped: chat unavailable', userId: user.id, error: TelegramService.describe(err).description });
          return;
        }
        throw err;
      }
    } catch (err) {
      if (err instanceof AppError && err.code === 'COOLDOWN') {
        const until = new Date((err.details as { until: string }).until);
        try {
          await ctx.reply(fill(await this.settings.text('bot.captchaCooldown'), { wait: formatWait(Math.ceil((until.getTime() - Date.now()) / 1000)) }));
        } catch {
          /* chat unavailable */
        }
        return;
      }
      if (TelegramService.isChatUnavailable(err)) {
        await this.prisma.user.update({ where: { id: user.id }, data: { botBlocked: true } }).catch(() => undefined);
        this.logger.warn({ msg: 'captcha delivery skipped: chat unavailable', userId: user.id, error: TelegramService.describe(err).description });
        return;
      }
      throw err;
    }
  }

  private async onCaptchaButton(ctx: Context, buttonId: string) {
    const user = await this.prisma.user.findUnique({ where: { telegramId: String(ctx.from!.id) } });
    const token = user ? await this.kv.get(BOT_CAPTCHA_KEY(user.id)) : null;
    if (!user || !token) {
      await ctx.answerCallbackQuery({ text: 'Проверка устарела. Нажмите /start' });
      return;
    }
    const seqKey = `capbot:seq:${user.id}`;
    const seq = [...((await this.kv.get(seqKey))?.split(',').filter(Boolean) ?? []), buttonId];
    await ctx.answerCallbackQuery({ text: `Нажато: ${seq.length} из 4` });
    if (seq.length < 4) {
      await this.kv.set(seqKey, seq.join(','), 180);
      return;
    }
    await this.kv.del(seqKey);
    await this.checkAnswer(ctx, user, token, seq.join(','));
  }

  private async checkAnswer(ctx: Context, user: User, token: string, answer: string) {
    const res = await this.captcha.verify(user.id, token, answer, null);
    if (res.ok) {
      await this.kv.del(BOT_CAPTCHA_KEY(user.id));
      await ctx.reply(await this.settings.text('bot.captchaOk'));
      await this.grantAccess(ctx, user, true);
      return;
    }
    if (res.attemptsLeft > 0) {
      const hint = res.reason === 'TOO_FAST' ? 'Слишком быстро. ' : '';
      await ctx.reply(hint + fill(await this.settings.text('bot.captchaFail'), { attempts: res.attemptsLeft }));
      return;
    }
    await this.kv.del(BOT_CAPTCHA_KEY(user.id));
    if (res.cooldownUntil) {
      await ctx.reply(fill(await this.settings.text('bot.captchaCooldown'), { wait: formatWait(Math.ceil((res.cooldownUntil.getTime() - Date.now()) / 1000)) }));
    } else {
      await this.sendCaptcha(ctx, user);
    }
  }

  /** Выдать доступ: кнопка web_app в сообщении + персональная кнопка меню чата. */
  private async grantAccess(ctx: Context, user: User, fresh: boolean) {
    const label = await this.settings.text('bot.openApp');
    try {
      await this.telegram.raw.setChatMenuButton({ chat_id: Number(user.chatId ?? user.telegramId), menu_button: { type: 'web_app', text: label.slice(0, 16), web_app: { url: this.telegram.webAppUrl('/') } } });
    } catch (err) {
      this.logger.warn({ msg: 'setChatMenuButton failed', error: TelegramService.describe(err).description });
    }
    await this.welcomeSvc.send(user.chatId ?? user.telegramId, user, label);
  }

  /** Совместимость: приветствие (используется в админке «Тест себе»). */
  sendWelcome(chatId: string | number, user: User, label?: string) {
    return this.welcomeSvc.send(chatId, user, label);
  }
}
