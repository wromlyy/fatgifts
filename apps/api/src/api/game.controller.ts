import { Body, Controller, Get, MessageEvent, Param, Post, Query, Res, Sse, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Observable, interval, map, merge, share } from 'rxjs';
import { z } from 'zod';
import type { User } from '@prisma/client';
import { CaptchaTrigger, isOneOf } from '@fw/shared';
import { AllowNoCaptcha, ClientIp, CurrentUser, DeviceHash, UserGuard } from '../auth/guards';
import { RateLimit } from '../common/rate-limit';
import { Errors } from '../common/errors';
import { CaptchaService } from '../captcha/captcha.service';
import { ChannelsService, GateMode } from '../channels/channels.service';
import { WheelService } from '../game/wheel.service';
import { SpinService } from '../game/spin.service';
import { InventoryService } from '../game/inventory.service';
import { PaymentsService } from '../payments/payments.service';
import { CryptoPayService } from '../payments/crypto-pay.service';
import { CRYPTO_PROVIDERS } from '../payments/crypto-providers';
import { ReferralsService } from '../game/referrals.service';
import { TasksService } from '../game/tasks.service';
import { FeedService } from '../game/feed.service';
import { PlayerService } from '../game/player.service';
import { WithdrawalService } from '../gifts/withdrawal.service';
import { CampaignsService } from '../game/campaigns.service';
import { SettingsService } from '../settings/settings.service';
import { PrismaService } from '../prisma/prisma.service';
import { BroadcastService } from '../bot/broadcast.service';
import { DecorService, EMOJI_ID_RE } from '../system/decor.service';
import { StoryService } from '../system/story.service';
import { EventsService } from '../common/events.service';
import { EmojiService } from '../system/emoji.service';
import { CollectiblesService } from '../game/collectibles.service';

const KeyBody = z.object({ key: z.string().min(8).max(64) });
const IdBody = z.object({ prizeId: z.string().min(1).max(64) });

@Controller()
@UseGuards(UserGuard)
export class GameController {
  constructor(
    private readonly captcha: CaptchaService,
    private readonly channels: ChannelsService,
    private readonly wheel: WheelService,
    private readonly spins: SpinService,
    private readonly inventory: InventoryService,
    private readonly payments: PaymentsService,
    private readonly referrals: ReferralsService,
    private readonly tasks: TasksService,
    private readonly player: PlayerService,
    private readonly withdrawals: WithdrawalService,
    private readonly campaigns: CampaignsService,
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly collectibles: CollectiblesService,
    private readonly crypto: CryptoPayService,
    private readonly story: StoryService,
  ) {}

  // ---------------------------------------------------------------- Капча в Mini App

  @Post('captcha/challenge')
  @AllowNoCaptcha()
  @RateLimit({ limit: 10, windowSec: 60 })
  async challenge(@CurrentUser() user: User, @Body() body: unknown) {
    const { reason, noTurnstile } = z.object({ reason: z.string().max(32).optional(), noTurnstile: z.boolean().optional() }).parse(body ?? {});
    const trigger = !user.captchaPassedAt ? 'ONBOARDING' : reason && isOneOf(CaptchaTrigger, reason) ? reason : 'SUSPICIOUS';
    return (await this.captcha.issue(user, trigger, 'WEBAPP', { noTurnstile })).dto;
  }

  @Post('captcha/verify')
  @AllowNoCaptcha()
  @RateLimit({ limit: 20, windowSec: 60 })
  async verify(@CurrentUser() user: User, @Body() body: unknown, @ClientIp() ip: string | null) {
    const { token, answer } = z.object({ token: z.string().min(10).max(64), answer: z.string().min(1).max(2048) }).parse(body);
    const res = await this.captcha.verify(user.id, token, answer, ip);
    return res.ok ? { ok: true, me: await this.player.me(user.id) } : { ok: false, reason: res.reason, attemptsLeft: res.attemptsLeft, cooldownUntil: res.cooldownUntil?.toISOString() ?? null };
  }

  // ---------------------------------------------------------------- Колесо

  @Get('wheel')
  async getWheel() {
    const [sectors, premiumWheel, packages, campaigns, content, wheels] = await Promise.all([
      this.wheel.sectorsDto('REGULAR'),
      this.wheel.wheelFor(true),
      this.payments.packages(),
      this.campaigns.active(),
      this.settings.content(),
      this.settings.get('wheels'),
    ]);
    return {
      sectors,
      // Режим «два колеса»: у премиум-круток своё колесо (null — крутят обычное).
      premiumSectors: premiumWheel === 'PREMIUM' ? await this.wheel.sectorsDto('PREMIUM') : null,
      wheels: { mode: premiumWheel === 'PREMIUM' ? 'DUAL' : 'SINGLE', regularTitle: wheels.regularTitle, premiumTitle: wheels.premiumTitle },
      packages,
      banners: campaigns.filter((c) => c.bannerUrl || c.description).map((c) => ({ id: c.id, title: c.title, description: c.description, bannerUrl: c.bannerUrl, link: c.bannerLink, endsAt: c.endsAt.toISOString() })),
      rules: content['app.rules'],
    };
  }

  @Post('spin')
  @RateLimit({ limit: 20, windowSec: 60 })
  spin(@CurrentUser() user: User, @Body() body: unknown, @ClientIp() ip: string | null, @DeviceHash() dev: string | null) {
    const { key, mode } = KeyBody.extend({ mode: z.enum(['regular', 'premium']).optional() }).parse(body);
    return this.spins.spin(user, key, { ip, deviceHash: dev }, mode);
  }

  // ---------------------------------------------------------------- ОП

  @Get('channels/gate')
  gate(@CurrentUser() user: User, @Query('mode') mode?: string) {
    return this.channels.gate(user, (['ENTRY', 'SPIN', 'WITHDRAWAL'].includes(mode ?? '') ? mode : 'SPIN') as GateMode);
  }

  @Post('channels/check')
  @RateLimit({ limit: 10, windowSec: 60 })
  check(@CurrentUser() user: User, @Body() body: unknown) {
    const { mode } = z.object({ mode: z.enum(['ENTRY', 'SPIN', 'WITHDRAWAL']).default('SPIN') }).parse(body ?? {});
    return this.channels.gate(user, mode, true);
  }

  // ---------------------------------------------------------------- Копилка

  @Get('inventory')
  async inv(@CurrentUser() user: User) {
    const [items, catalog, economy] = await Promise.all([this.inventory.list(user.id), this.inventory.catalog.get(), this.settings.get('economy')]);
    return { coins: user.coins, items, catalog, coinsPerStar: economy.coinsPerStar, coinsPerExchangeSpin: economy.coinsPerExchangeSpin };
  }

  @Post('inventory/:id/exchange-coins')
  @RateLimit({ limit: 30, windowSec: 60 })
  exchangeCoins(@CurrentUser() user: User, @Param('id') id: string) {
    return this.inventory.exchangeForCoins(user, id);
  }

  /** Обмен подарка на прокруты отключён: подарок можно вывести или обменять на звёзды. */
  @Post('inventory/:id/exchange-spins')
  exchangeSpinsDisabled() {
    throw Errors.notAllowed('Обмен подарка на прокруты больше недоступен — подарок можно вывести или обменять на звёзды');
  }

  @Post('inventory/:id/withdraw')
  @RateLimit({ limit: 5, windowSec: 60 })
  withdraw(@CurrentUser() user: User, @Param('id') id: string, @Body() body: unknown, @ClientIp() ip: string | null, @DeviceHash() dev: string | null) {
    const { key } = KeyBody.parse(body);
    return this.withdrawals.request(user, id, key, { ip, deviceHash: dev });
  }

  /** Картинка выигрыша для сторис Telegram. */
  @Post('inventory/:id/story')
  @RateLimit({ limit: 6, windowSec: 60 })
  shareStory(@CurrentUser() user: User, @Param('id') id: string) {
    return this.story.create(user, id);
  }

  @Post('inventory/buy')
  @RateLimit({ limit: 10, windowSec: 60 })
  buy(@CurrentUser() user: User, @Body() body: unknown) {
    const { prizeId, key } = IdBody.merge(KeyBody).parse(body);
    return this.inventory.buyWithCoins(user, prizeId, key);
  }

  /** Купить подарок в магазине за Telegram Stars (полная реальная цена). */
  @Post('inventory/purchase')
  @RateLimit({ limit: 10, windowSec: 60 })
  purchase(@CurrentUser() user: User, @Body() body: unknown) {
    return this.payments.createGiftInvoice(user, IdBody.parse(body).prizeId);
  }

  /** Обменять собранные кепки на подарок. */
  /** Обменять собранную коллекцию (кепки и др.) на подарок. */
  @Post('caps/claim')
  @RateLimit({ limit: 10, windowSec: 60 })
  async claimCaps(@CurrentUser() user: User, @Body() body: unknown) {
    const { key, collectibleId } = KeyBody.extend({ collectibleId: z.string().min(1).max(40).default('caps') }).parse(body);
    const r = await this.collectibles.claim(user, collectibleId, key);
    return { ...r, me: await this.player.me(user.id) };
  }

  @Post('inventory/topup')
  @RateLimit({ limit: 10, windowSec: 60 })
  topup(@CurrentUser() user: User, @Body() body: unknown) {
    return this.payments.createTopupInvoice(user, IdBody.parse(body).prizeId);
  }

  // ---------------------------------------------------------------- Платежи

  @Get('packages')
  packages() {
    return this.payments.packages();
  }

  @Post('payments/invoice')
  @RateLimit({ limit: 10, windowSec: 60 })
  invoice(@CurrentUser() user: User, @Body() body: unknown) {
    const { packageId } = z.object({ packageId: z.string().min(1).max(64) }).parse(body);
    return this.payments.createPackageInvoice(user, packageId);
  }

  @Post('payments/balance')
  @RateLimit({ limit: 10, windowSec: 60 })
  balance(@CurrentUser() user: User, @Body() body: unknown) {
    const { stars } = z.object({ stars: z.number().int().min(1).max(10_000) }).parse(body);
    return this.payments.createBalanceInvoice(user, stars);
  }

  @Get('payments/methods')
  topupMethods() {
    return this.crypto.methods();
  }

  @Post('payments/crypto')
  @RateLimit({ limit: 6, windowSec: 60 })
  cryptoInvoice(@CurrentUser() user: User, @Body() body: unknown) {
    return this.crypto.create(user, z.object({ provider: z.enum(CRYPTO_PROVIDERS), asset: z.enum(['GRAM', 'USDT']), stars: z.number().int().positive().optional(), packageId: z.string().min(1).max(64).optional() }).refine((b) => (b.stars === undefined) !== (b.packageId === undefined), 'Укажите сумму или пакет').parse(body));
  }

  @Get('payments/:id')
  async paymentStatus(@CurrentUser() user: User, @Param('id') id: string) {
    let p = await this.prisma.payment.findFirst({ where: { id, userId: user.id } });
    if (!p) throw Errors.notFound('Платёж');
    if (p.currency === 'USD' && p.status === 'PENDING') {
      // Сбой сервиса оплаты не ошибка для игрока: счёт проверит фоновый опрос.
      await this.crypto.refresh(p).catch(() => undefined);
      p = await this.prisma.payment.findUniqueOrThrow({ where: { id } });
    }
    return { id: p.id, status: p.status, me: await this.player.me(user.id) };
  }

  // ---------------------------------------------------------------- Друзья, задания, промо

  @Get('referrals')
  async refs(@CurrentUser() user: User) {
    const me = await this.player.me(user);
    return this.referrals.info(user, me.refLink);
  }

  @Get('tasks')
  tasksList(@CurrentUser() user: User) {
    return this.tasks.list(user);
  }

  @Post('tasks/:id/claim')
  @RateLimit({ limit: 20, windowSec: 60 })
  claim(@CurrentUser() user: User, @Param('id') id: string) {
    return this.tasks.claim(user, id);
  }

  @Post('promo')
  @RateLimit({ limit: 5, windowSec: 60 })
  promo(@CurrentUser() user: User, @Body() body: unknown) {
    return this.tasks.redeemPromo(user, z.object({ code: z.string().min(1).max(64) }).parse(body).code);
  }

  // ---------------------------------------------------------------- Профиль и поддержка

  @Get('profile')
  async profile(@CurrentUser() user: User) {
    const [me, withdrawals, wins] = await Promise.all([
      this.player.me(user),
      this.withdrawals.history(user.id),
      this.prisma.spin.count({ where: { userId: user.id, prize: { type: { in: ['REAL', 'VIRTUAL', 'NFT'] } } } }),
    ]);
    return { me, withdrawals, giftWins: wins };
  }

  @Post('withdrawals/:id/received')
  received(@CurrentUser() user: User, @Param('id') id: string) {
    return this.withdrawals.markReceived(id, user.id);
  }

  @Get('support')
  myTickets(@CurrentUser() user: User) {
    return this.prisma.supportTicket.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20 });
  }

  @Post('support')
  @RateLimit({ limit: 3, windowSec: 600 })
  async ticket(@CurrentUser() user: User, @Body() body: unknown) {
    if (!(await this.settings.get('features')).support) throw Errors.notAllowed('Поддержка временно недоступна');
    const { subject, message } = z.object({ subject: z.string().min(2).max(120), message: z.string().min(5).max(2000) }).parse(body);
    const ticket = await this.prisma.supportTicket.create({ data: { userId: user.id, subject, message } });
    this.events.emit('support.created', { ticketId: ticket.id });
    return ticket;
  }
}

/** Публичные маршруты без авторизации: лента (SSE), контент, редирект кликов рассылок. */
@Controller()
export class PublicController {
  constructor(
    private readonly feed: FeedService,
    private readonly settings: SettingsService,
    private readonly broadcasts: BroadcastService,
    private readonly decorService: DecorService,
    private readonly emoji: EmojiService,
    private readonly prisma: PrismaService,
    private readonly story: StoryService,
  ) {}

  @Get('feed')
  @RateLimit({ limit: 60, windowSec: 60 })
  async feedList(@Query('before') before?: string) {
    if (!(await this.settings.get('features')).feed) return [];
    return this.feed.recent(30, before && !Number.isNaN(Date.parse(before)) ? before : undefined);
  }

  @Sse('feed/stream')
  stream(): Observable<MessageEvent> {
    // keep-alive каждые 25 с, чтобы прокси не рвали соединение
    return merge(
      this.feed.stream.pipe(map((item) => ({ type: 'win', data: item }) as MessageEvent)),
      this.ping,
    );
  }

  private readonly ping = interval(25_000).pipe(map(() => ({ type: 'ping', data: '' }) as MessageEvent), share());

  /** Фоновые премиум-эмодзи: список и параметры раскладки. */
  @Get('decor')
  @RateLimit({ limit: 120, windowSec: 60 })
  decor() {
    return this.decorService.config();
  }

  /** Картинка премиум-эмодзи (кешируется сервером и браузером). Только из списка в настройках. */
  @Get('decor/emoji/:id')
  @RateLimit({ limit: 300, windowSec: 60 })
  async decorEmoji(@Param('id') id: string, @Res() res: Response) {
    if (!EMOJI_ID_RE.test(id) || !(await this.decorService.isConfigured(id))) {
      res.status(404).end();
      return;
    }
    const img = await this.decorService.image(id);
    if (!img) {
      res.status(404).setHeader('Cache-Control', 'public, max-age=300').end();
      return;
    }
    res.setHeader('Content-Type', img.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(img.buffer);
  }

  /**
   * Картинка кепки: премиум-эмодзи из настроек (settings.caps.emojiId), получает бот.
   * Без бота или при ошибке — запасная картинка /prizes/cap.svg.
   */
  @Get('caps/icon')
  @RateLimit({ limit: 300, windowSec: 60 })
  async capsIcon(@Res() res: Response) {
    const caps = await this.prisma.collectible.findUnique({ where: { id: 'caps' } });
    const emojiId = caps?.emojiId ?? (await this.settings.get('caps')).emojiId;
    const img = EMOJI_ID_RE.test(emojiId) ? await this.decorService.image(emojiId).catch(() => null) : null;
    if (!img) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.redirect(302, '/prizes/cap.svg');
      return;
    }
    res.setHeader('Content-Type', img.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(img.buffer);
  }

  /** Картинка премиум-эмодзи из библиотеки (описания розыгрышей, редактор, плашки). */
  @Get('emoji/:id')
  @RateLimit({ limit: 600, windowSec: 60 })
  async emojiImage(@Param('id') id: string, @Res() res: Response) {
    if (!(await this.emoji.isKnown(id))) {
      res.status(404).setHeader('Cache-Control', 'public, max-age=60').end();
      return;
    }
    const img = await this.decorService.image(id).catch(() => null);
    if (!img) {
      res.status(404).setHeader('Cache-Control', 'public, max-age=120').end();
      return;
    }
    res.setHeader('Content-Type', img.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(img.buffer);
  }

  /** Картинка для сторис: её скачивает Telegram, поэтому без авторизации, но с подписью в имени. */
  @Get('story/:file')
  @RateLimit({ limit: 60, windowSec: 60 })
  async storyImage(@Param('file') file: string, @Res() res: Response) {
    const png = await this.story.image(file).catch(() => null);
    if (!png) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(png);
  }

  /** Название приложения (без авторизации: нужно до входа). */
  @Get('branding')
  async branding() {
    const b = await this.settings.get('branding');
    return { appName: b.appName };
  }

  /** Глобальные цвета оформления: Mini App и админка применяют их при старте. */
  @Get('theme')
  @RateLimit({ limit: 120, windowSec: 60 })
  theme() {
    return this.settings.get('theme');
  }

  @Get('content')
  async content() {
    const c = await this.settings.content();
    return { rules: c['app.rules'], faq: c['app.faq'] };
  }

  @Get('r/:deliveryId')
  async redirect(@Param('deliveryId') id: string, @Query('to') to: string | undefined, @Res() res: Response) {
    await this.broadcasts.click(id).catch(() => undefined);
    const target = to && /^https:\/\//.test(to) ? to : '/';
    res.redirect(302, target);
  }
}
