import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, AdminPrincipal, Critical, CurrentAdmin, RequirePerm, AdminRequest } from './admin-auth';
import { AuditService } from '../common/audit.service';
import { AppError, Errors } from '../common/errors';
import { SettingsService } from '../settings/settings.service';
import { WithdrawalService } from '../gifts/withdrawal.service';
import { GiftQueueService } from '../gifts/gift-queue.service';
import { GiftAccountService } from '../gifts/gift-account.service';
import { SessionFileError } from '../gifts/session-file';
import { CryptoPayService } from '../payments/crypto-pay.service';
import { CRYPTO_PROVIDERS } from '../payments/crypto-providers';
import { PaymentsService } from '../payments/payments.service';
import { ChannelsService } from '../channels/channels.service';
import { BroadcastService, ButtonsSchema, SegmentSchema } from '../bot/broadcast.service';
import { NotifyService } from '../bot/notify.service';
import { BackupService } from '../system/backup.service';
import { StorageService } from '../system/storage.service';
import { KvService } from '../common/kv.service';
import { TelegramService } from '../telegram/telegram.service';
import { LifecycleService } from '../common/lifecycle.service';
import { EventsService } from '../common/events.service';
import { fill } from '../common/util';
import { sanitizeTgHtml, tgEmojiIds, tgTextLength } from '@fw/shared';
import { EmojiService } from '../system/emoji.service';
import { ChatsService } from '../channels/chats.service';
import { MessagingService } from '../system/messaging.service';
import { BotService } from '../bot/bot.service';
import { features, loadEnv } from '../config/env';

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminOpsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly withdrawals: WithdrawalService,
    private readonly queue: GiftQueueService,
    private readonly account: GiftAccountService,
    private readonly payments: PaymentsService,
    private readonly channels: ChannelsService,
    private readonly broadcasts: BroadcastService,
    private readonly notify: NotifyService,
    private readonly backup: BackupService,
    private readonly storage: StorageService,
    private readonly kv: KvService,
    private readonly telegram: TelegramService,
    private readonly lifecycle: LifecycleService,
    private readonly events: EventsService,
    private readonly emoji: EmojiService,
    private readonly chats: ChatsService,
    private readonly messaging: MessagingService,
    private readonly bot: BotService,
    private readonly crypto: CryptoPayService,
  ) {}

  // ================================================================ 5. Заявки на вывод

  @Get('withdrawals')
  @RequirePerm('withdrawals.view')
  async list(@Query('status') status?: string, @Query('manual') manual?: string, @Query('page') page = '1') {
    const p = Math.max(1, Number(page) || 1);
    const where = { ...(status ? { status } : {}), ...(manual === '1' ? { requiresManual: true, status: 'PENDING' } : {}) };
    const [items, total, stats] = await Promise.all([
      this.prisma.withdrawalRequest.findMany({ where, include: { prize: true, user: { select: { telegramId: true, username: true, riskScore: true } }, dispatches: { orderBy: { createdAt: 'desc' }, take: 3 } }, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 50, take: 50 }),
      this.prisma.withdrawalRequest.count({ where }),
      this.queue.stats(),
    ]);
    return { items, total, stats, rules: await this.settings.get('withdrawal') };
  }

  @Get('withdrawals/:id')
  @RequirePerm('withdrawals.view')
  detail(@Param('id') id: string) {
    return this.prisma.withdrawalRequest.findUniqueOrThrow({ where: { id }, include: { prize: true, user: true, dispatches: { orderBy: { createdAt: 'desc' } } } });
  }

  /** Отправить сейчас через юзербот (в т.ч. заявки на ручной модерации). */
  @Post('withdrawals/:id/send')
  @RequirePerm('withdrawals.manage')
  async sendNow(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const w = await this.prisma.withdrawalRequest.findUniqueOrThrow({ where: { id } });
    if (!['PENDING', 'FAILED'].includes(w.status)) throw Errors.notAllowed('Заявка уже обработана');
    if (w.status === 'FAILED') {
      const item = await this.prisma.inventoryItem.updateMany({ where: { id: w.inventoryItemId, status: 'OWNED' }, data: { status: 'WITHDRAWING' } });
      if (item.count === 0) throw Errors.notAllowed('Подарок уже использован пользователем');
      await this.prisma.withdrawalRequest.update({ where: { id }, data: { status: 'PENDING' } });
    }
    await this.prisma.withdrawalRequest.update({ where: { id }, data: { requiresManual: false, nextAttemptAt: null, handledBy: admin.telegramId } });
    await this.audit.admin(admin, 'withdrawals.send', id);
    const res = await this.lifecycle.track(this.queue.process(id, this.queue.userbot, admin.telegramId));
    return { ok: true, result: res ? res.status : 'SENT' };
  }

  /** Отметить как отправленную вручную (подарок отправлен админом из клиента Telegram). */
  @Post('withdrawals/:id/mark-sent')
  @RequirePerm('withdrawals.manage')
  async markSent(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { starsCost } = z.object({ starsCost: z.number().int().min(0).default(0) }).parse(body ?? {});
    const w = await this.prisma.withdrawalRequest.findUniqueOrThrow({ where: { id } });
    if (!['PENDING', 'PROCESSING'].includes(w.status)) throw Errors.notAllowed('Заявка уже обработана');
    await this.prisma.$transaction([
      this.prisma.giftDispatch.create({ data: { withdrawalId: id, attempt: w.attempts + 1, dispatchKey: `${id}:manual:${Date.now()}`, sender: 'MANUAL', status: 'SENT', starsCost, startedAt: new Date(), finishedAt: new Date() } }),
      this.prisma.withdrawalRequest.update({ where: { id }, data: { status: 'SENT', sentAt: new Date(), handledBy: admin.telegramId, requiresManual: false, userMessage: null } }),
      this.prisma.inventoryItem.update({ where: { id: w.inventoryItemId }, data: { status: 'WITHDRAWN' } }),
    ]);
    await this.audit.admin(admin, 'withdrawals.mark_sent', id, { starsCost });
    this.events.emit('withdrawal.updated', { withdrawalId: id, userId: w.userId, status: 'SENT' });
    return { ok: true };
  }

  @Post('withdrawals/:id/retry')
  @RequirePerm('withdrawals.manage')
  async retry(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const w = await this.prisma.withdrawalRequest.findUniqueOrThrow({ where: { id } });
    if (w.status === 'FAILED') {
      const item = await this.prisma.inventoryItem.updateMany({ where: { id: w.inventoryItemId, status: 'OWNED' }, data: { status: 'WITHDRAWING' } });
      if (item.count === 0) throw Errors.notAllowed('Подарок уже использован пользователем');
    } else if (w.status !== 'PENDING') throw Errors.notAllowed('Повтор возможен для «Ожидает» и «Ошибка»');
    await this.prisma.withdrawalRequest.update({ where: { id }, data: { status: 'PENDING', nextAttemptAt: null, attempts: 0, errorCode: null } });
    await this.audit.admin(admin, 'withdrawals.retry', id);
    return { ok: true };
  }

  @Post('withdrawals/:id/cancel')
  @RequirePerm('withdrawals.manage')
  async cancel(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { reason } = z.object({ reason: z.string().min(2).max(300) }).parse(body);
    const w = await this.withdrawals.returnToInventory(id, 'REJECTED', { rejectReason: reason, userMessage: `Заявка отклонена: ${reason}. Подарок вернулся в копилку`, handledBy: admin.telegramId });
    if (!w) throw Errors.notAllowed('Заявку уже нельзя отменить');
    await this.audit.admin(admin, 'withdrawals.cancel', id, { reason });
    return { ok: true };
  }

  @Post('withdrawals/bulk')
  @RequirePerm('withdrawals.manage')
  async bulk(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { ids, action, reason } = z.object({ ids: z.array(z.string()).min(1).max(200), action: z.enum(['approve', 'cancel', 'retry']), reason: z.string().max(300).default('Массовое действие') }).parse(body);
    let done = 0;
    for (const id of ids) {
      try {
        if (action === 'approve') {
          const r = await this.prisma.withdrawalRequest.updateMany({ where: { id, status: 'PENDING' }, data: { requiresManual: false, nextAttemptAt: null, handledBy: admin.telegramId } });
          done += r.count;
        } else if (action === 'cancel') {
          if (await this.withdrawals.returnToInventory(id, 'REJECTED', { rejectReason: reason, userMessage: `Заявка отклонена: ${reason}`, handledBy: admin.telegramId })) done++;
        } else {
          const r = await this.prisma.withdrawalRequest.updateMany({ where: { id, status: 'PENDING' }, data: { nextAttemptAt: null, attempts: 0 } });
          done += r.count;
        }
      } catch {
        /* следующая */
      }
    }
    await this.audit.admin(admin, `withdrawals.bulk_${action}`, null, { ids, done });
    return { done };
  }

  // ================================================================ 15. Подарочный аккаунт

  @Get('gift')
  @RequirePerm('gift.view')
  async gift() {
    const rec = await this.account.record();
    const dispatches = await this.prisma.giftDispatch.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { withdrawal: { select: { prize: { select: { name: true } }, user: { select: { telegramId: true, username: true } } } } } });
    return {
      configured: this.account.configured,
      credsSource: this.account.credsSource,
      apiId: this.account.apiId,
      connected: this.account.connected,
      status: rec.status,
      username: rec.username,
      phone: rec.phoneMasked,
      starsBalance: rec.starsBalance,
      balanceAt: rec.balanceAt,
      lastError: rec.lastError,
      hasSession: Boolean(rec.sessionEnc),
      queue: await this.queue.stats(),
      rules: await this.settings.get('withdrawal'),
      dispatches,
    };
  }

  @Get('gift/catalog')
  @RequirePerm('gift.view')
  async catalog(@Query('force') force?: string) {
    const gifts = await this.account.catalog(force === '1');
    const prizes = await this.prisma.prize.findMany({ where: { telegramGiftId: { not: null } }, select: { id: true, name: true, telegramGiftId: true } });
    return gifts.map((g) => ({ ...g, mappedTo: prizes.filter((p) => p.telegramGiftId === g.id).map((p) => p.name) }));
  }

  /**
   * Импорт реальных картинок подарков из каталога Telegram в S3 (или /data/uploads)
   * и подстановка их в призы. Берутся подарки, привязанные через telegramGiftId.
   */
  @Post('gift/import-images')
  @RequirePerm('prizes.edit')
  async importGiftImages(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { prizeIds } = z.object({ prizeIds: z.array(z.string().min(1)).max(50).optional() }).parse(body ?? {});
    const prizes = await this.prisma.prize.findMany({
      where: { telegramGiftId: { not: null }, ...(prizeIds?.length ? { id: { in: prizeIds } } : {}) },
    });
    if (!prizes.length) throw Errors.validation('Нет призов с привязанным telegramGiftId');
    const result: { prize: string; ok: boolean; url?: string; error?: string }[] = [];
    for (const prize of prizes) {
      try {
        const img = await this.account.giftImage(prize.telegramGiftId!);
        if (!img) {
          result.push({ prize: prize.name, ok: false, error: 'подарок не найден в каталоге' });
          continue;
        }
        const url = await this.storage.uploadMedia(img.buffer, img.contentType, 'prizes');
        await this.prisma.prize.update({ where: { id: prize.id }, data: { imageUrl: url } });
        result.push({ prize: prize.name, ok: true, url });
      } catch (err) {
        result.push({ prize: prize.name, ok: false, error: String((err as Error)?.message ?? err).slice(0, 160) });
      }
    }
    await this.audit.admin(admin, 'gift.import_images', null, result);
    return { result, updated: result.filter((r) => r.ok).length };
  }

  @Post('gift/balance')
  @RequirePerm('gift.view')
  async balance() {
    return { balance: await this.account.refreshBalance() };
  }

  @Post('gift/login/start')
  @RequirePerm('gift.manage')
  @Critical()
  async loginStart(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { phone, apiId, apiHash } = z
      .object({
        phone: z.string().transform((v) => v.replace(/[\s()-]/g, '')).pipe(z.string().regex(/^\+?\d{8,15}$/, 'Номер в формате +79991234567')),
        apiId: z.coerce.number().int().positive().max(2_147_483_647).optional(),
        apiHash: z.string().trim().regex(/^[0-9a-f]{32}$/i, 'API hash — 32 символа (0-9, a-f)').optional(),
      })
      .refine((v) => Boolean(v.apiId) === Boolean(v.apiHash), 'Укажите и API ID, и API hash')
      .parse(body);
    const r = await this.giftStep(() => this.account.startLogin(phone, apiId && apiHash ? { apiId, apiHash } : undefined));
    await this.audit.admin(admin, 'gift.login_start', null);
    return r;
  }

  @Post('gift/login/code')
  @RequirePerm('gift.manage')
  async loginCode(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { code, password } = z.object({ code: z.string().transform((v) => v.replace(/\D/g, '')).pipe(z.string().regex(/^\d{4,8}$/, 'Код — 5 цифр из Telegram')), password: z.string().max(256).optional() }).parse(body);
    const r = await this.giftStep(() => this.account.submitCode(code, password || undefined));
    await this.audit.admin(admin, 'gift.login_code', null, { needPassword: r.needPassword });
    return r;
  }

  /** Ошибки входа (неверный код, API ID, нет связи с Telegram) — понятным текстом, а не «Внутренняя ошибка». */
  private async giftStep<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof AppError) throw err;
      const msg = String((err as Error)?.message ?? err);
      throw Errors.validation(/^[A-Z_0-9]+$/.test(msg) ? `Telegram: ${msg}` : msg.slice(0, 300));
    }
  }

  @Post('gift/login/cancel')
  @RequirePerm('gift.manage')
  async loginCancel(@CurrentAdmin() admin: AdminPrincipal) {
    await this.account.cancelLogin();
    await this.audit.admin(admin, 'gift.login_cancel', null);
    return { ok: true };
  }

  @Post('gift/login/password')
  @RequirePerm('gift.manage')
  async loginPassword(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { password } = z.object({ password: z.string().min(1).max(256) }).parse(body);
    await this.giftStep(() => this.account.submitPassword(password));
    await this.audit.admin(admin, 'gift.login_done', null);
    return { ok: true };
  }

  /**
   * Добавить юзербота одним бинарным файлом .session (Telethon / Pyrogram).
   * Тело — сырой файл (application/octet-stream), пароль подтверждения — в X-Confirm-Password.
   */
  @Post('gift/session-file')
  @RequirePerm('gift.manage')
  @Critical()
  async importSession(@Req() req: Request, @CurrentAdmin() admin: AdminPrincipal) {
    const buf = req.body as unknown;
    if (!Buffer.isBuffer(buf) || !buf.length) throw Errors.validation('Пустой файл. Выберите файл .session');
    try {
      const r = await this.lifecycle.track(this.account.importSessionFile(buf));
      await this.audit.admin(admin, 'gift.session_import', r.userId, { format: r.format, username: r.username });
      return r;
    } catch (err) {
      if (err instanceof SessionFileError) throw Errors.validation(err.message);
      throw err;
    }
  }

  @Post('gift/reconnect')
  @RequirePerm('gift.manage')
  async reconnect(@CurrentAdmin() admin: AdminPrincipal) {
    await this.account.connect();
    await this.audit.admin(admin, 'gift.reconnect', null);
    return { connected: this.account.connected };
  }

  @Post('gift/logout')
  @RequirePerm('gift.manage')
  @Critical()
  async logout(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { revoke } = z.object({ revoke: z.boolean().default(false) }).parse(body);
    await this.account.logout(revoke);
    await this.audit.admin(admin, 'gift.logout', null, { revoke });
    return { ok: true };
  }

  @Post('gift/queue')
  @RequirePerm('gift.manage')
  async queueControl(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { paused } = z.object({ paused: z.boolean() }).parse(body);
    this.queue.paused = paused;
    await this.audit.admin(admin, paused ? 'gift.queue_pause' : 'gift.queue_resume', null);
    return this.queue.stats();
  }

  /** Kill-switch: мгновенная остановка всех отправок. Выключение — с подтверждением. */
  @Post('gift/kill-switch')
  @RequirePerm('gift.manage')
  async killSwitch(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal, @Req() req: AdminRequest) {
    const { on } = z.object({ on: z.boolean() }).parse(body);
    if (!on) {
      if (req.header('x-admin-confirm') !== 'yes') throw Errors.notAllowed('Подтвердите операцию');
    }
    await this.settings.update('withdrawal', { killSwitch: on }, admin.telegramId);
    await this.audit.admin(admin, on ? 'gift.kill_on' : 'gift.kill_off', null);
    if (on) this.notify.alertAdmins('kill_switch', `Kill-switch отправок включён админом ${admin.telegramId}`);
    return { killSwitch: on };
  }

  @Put('gift/prize-map/:prizeId')
  @RequirePerm('prizes.edit')
  async mapGift(@Param('prizeId') prizeId: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { telegramGiftId, starCost } = z.object({ telegramGiftId: z.string().regex(/^\d+$/).nullable(), starCost: z.number().int().min(0).optional() }).parse(body);
    const p = await this.prisma.prize.update({ where: { id: prizeId }, data: { telegramGiftId, ...(starCost !== undefined ? { starCost } : {}) } });
    await this.audit.admin(admin, 'gift.map', prizeId, { telegramGiftId, starCost });
    return p;
  }

  // ================================================================ 7. Платежи и Stars

  @Get('payments')
  @RequirePerm('payments.view')
  async paymentsList(@Query('status') status?: string, @Query('page') page = '1') {
    const p = Math.max(1, Number(page) || 1);
    const where = status ? { status } : {};
    const day = new Date(Date.now() - 86_400_000), week = new Date(Date.now() - 7 * 86_400_000), month = new Date(Date.now() - 30 * 86_400_000);
    const [items, total, d, w, m, all, rec] = await Promise.all([
      this.prisma.payment.findMany({ where, include: { user: { select: { telegramId: true, username: true } }, package: { select: { title: true } } }, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 50, take: 50 }),
      this.prisma.payment.count({ where }),
      this.payments.summary(day),
      this.payments.summary(week),
      this.payments.summary(month),
      this.payments.summary(new Date(0)),
      this.account.record(),
    ]);
    return { items, total, summary: { day: d, week: w, month: m, all }, giftAccountBalance: rec.starsBalance };
  }

  @Get('crypto')
  @RequirePerm('system.manage')
  cryptoList() {
    return this.crypto.admin();
  }

  @Put('crypto/:provider')
  @RequirePerm('system.manage')
  async cryptoConnect(@Param('provider') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const provider = z.enum(CRYPTO_PROVIDERS).parse(id);
    const { token } = z.object({ token: z.string().trim().min(10).max(4000).regex(/^[\x21-\x7e]+$/) }).parse(body);
    const r = await this.crypto.connect(provider, token);
    await this.audit.admin(admin, 'crypto.connect', provider, { name: r.name });
    return r;
  }

  @Delete('crypto/:provider')
  @RequirePerm('system.manage')
  async cryptoDisconnect(@Param('provider') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const provider = z.enum(CRYPTO_PROVIDERS).parse(id);
    await this.crypto.disconnect(provider);
    await this.audit.admin(admin, 'crypto.disconnect', provider);
    return { ok: true };
  }

  @Get('packages')
  @RequirePerm('packages.edit')
  packagesList() {
    return this.prisma.starPackage.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { payments: true } } } });
  }

  @Post('packages')
  @RequirePerm('packages.edit')
  async savePackage(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const d = z.object({ id: z.string().optional(), title: z.string().min(1).max(32), spins: z.number().int().min(0).max(10_000), bonusSpins: z.number().int().min(0).max(10_000), coins: z.number().int().min(0).max(1_000_000), priceStars: z.number().int().min(1).max(100_000), badge: z.string().max(16).nullable().optional(), isPromo: z.boolean(), enabled: z.boolean(), sortOrder: z.number().int(), validFrom: z.string().datetime().nullable().optional(), validTo: z.string().datetime().nullable().optional() }).parse(body);
    const { id, ...rest } = d;
    const data = { ...rest, validFrom: rest.validFrom ? new Date(rest.validFrom) : null, validTo: rest.validTo ? new Date(rest.validTo) : null };
    const p = id ? await this.prisma.starPackage.update({ where: { id }, data }) : await this.prisma.starPackage.create({ data });
    await this.audit.admin(admin, id ? 'packages.update' : 'packages.create', p.id, data);
    return p;
  }

  @Delete('packages/:id')
  @RequirePerm('packages.edit')
  async deletePackage(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    await this.prisma.starPackage.update({ where: { id }, data: { enabled: false } });
    await this.audit.admin(admin, 'packages.disable', id);
    return { ok: true };
  }

  // ================================================================ 8. Обязательные подписки

  @Get('channels')
  @RequirePerm('channels.edit')
  async channelsList() {
    const list = await this.prisma.requiredChannel.findMany({ orderBy: { sortOrder: 'asc' } });
    const checks = await this.prisma.channelCheck.groupBy({ by: ['channelId'], _count: { _all: true } });
    const members = await this.prisma.channelCheck.groupBy({ by: ['channelId'], where: { isMember: true }, _count: { _all: true } });
    return {
      channels: list.map((c) => {
        const checked = checks.find((x) => x.channelId === c.id)?._count._all ?? 0;
        const now = members.find((x) => x.channelId === c.id)?._count._all ?? 0;
        return { ...c, checked, membersNow: now, conversionPct: checked ? Math.round((now / checked) * 100) : 0 };
      }),
      settings: await this.settings.get('channels'),
    };
  }

  @Post('channels')
  @RequirePerm('channels.edit')
  async saveChannel(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const d = z.object({ id: z.string().optional(), chatId: z.string().regex(/^(@[A-Za-z0-9_]{4,32}|-?\d{5,20})$/), title: z.string().min(1).max(80), inviteLink: z.string().url().nullable().optional(), mode: z.enum(['ENTRY', 'SPIN', 'WITHDRAWAL']), enabled: z.boolean(), rewardCoins: z.number().int().min(0).max(100_000), rewardSpins: z.number().int().min(0).max(100), sortOrder: z.number().int() }).parse(body);
    const { id, ...data } = d;
    const c = id ? await this.prisma.requiredChannel.update({ where: { id }, data }) : await this.prisma.requiredChannel.create({ data });
    this.channels.invalidate();
    await this.audit.admin(admin, id ? 'channels.update' : 'channels.create', c.id, data);
    return { channel: c, access: await this.channels.checkBotAccess(c.id) };
  }

  @Post('channels/:id/check-access')
  @RequirePerm('channels.edit')
  checkAccess(@Param('id') id: string) {
    return this.channels.checkBotAccess(id);
  }

  @Delete('channels/:id')
  @RequirePerm('channels.edit')
  async deleteChannel(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    await this.prisma.requiredChannel.delete({ where: { id } });
    this.channels.invalidate();
    await this.audit.admin(admin, 'channels.delete', id);
    return { ok: true };
  }

  // ================================================================ 9. Рассылки

  @Get('broadcasts')
  @RequirePerm('broadcasts.manage')
  broadcastsList(@Query('templates') templates?: string) {
    return this.prisma.broadcast.findMany({ where: templates === '1' ? { isTemplate: true } : {}, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  @Post('broadcasts')
  @RequirePerm('broadcasts.manage')
  async saveBroadcast(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const d = z
      .object({
        id: z.string().optional(),
        title: z.string().min(1).max(120),
        text: z.string().min(1).max(20_000),
        parseMode: z.enum(['HTML', 'MarkdownV2']).default('HTML'),
        mediaUrl: z.string().max(1000).refine((v) => /^(https:\/\/|\/uploads\/)/.test(v), 'Медиа: загрузите файл или укажите https-ссылку').nullable().optional(),
        mediaType: z.enum(['PHOTO', 'VIDEO', 'ANIMATION']).nullable().optional(),
        buttons: ButtonsSchema.default([]),
        segment: SegmentSchema,
        sendDm: z.boolean().default(true),
        targetChats: z.array(z.string().regex(/^(@[A-Za-z0-9_]{4,64}|-\d{5,20})$/)).max(20).default([]),
        scheduledAt: z.string().datetime().nullable().optional(),
        isTemplate: z.boolean().default(false),
        triggerKey: z.enum(['FREE_SPIN_READY', 'STREAK_EXPIRING', 'WINBACK']).nullable().optional(),
      })
      .parse(body);
    if (!d.sendDm && !d.targetChats.length && !d.triggerKey && !d.isTemplate) throw Errors.validation('Выберите, куда отправить: в личку и/или в каналы');
    // Текст хранится в очищенном Telegram HTML; лимиты — как у Telegram (подпись к медиа 1024, текст 4096).
    const text = d.parseMode === 'HTML' ? sanitizeTgHtml(d.text) : d.text;
    const len = d.parseMode === 'HTML' ? tgTextLength(text) : text.length;
    if (!len && !d.mediaUrl) throw Errors.validation('Пустое сообщение');
    if (len > (d.mediaUrl ? 1024 : 4096)) throw Errors.validation(`Слишком длинный текст: ${len} из ${d.mediaUrl ? 1024 : 4096} символов${d.mediaUrl ? ' (подпись к медиа)' : ''}`);
    if (d.parseMode === 'HTML') await this.emoji.remember(tgEmojiIds(text), admin.telegramId);
    const data = { title: d.title, text, parseMode: d.parseMode, mediaUrl: d.mediaUrl ?? null, mediaType: d.mediaUrl ? d.mediaType ?? 'PHOTO' : null, buttonsJson: JSON.stringify(d.buttons), segmentJson: JSON.stringify(d.segment), sendDm: d.sendDm, targetChatsJson: JSON.stringify(d.targetChats), scheduledAt: d.scheduledAt ? new Date(d.scheduledAt) : null, isTemplate: d.isTemplate, triggerKey: d.triggerKey ?? null, createdBy: admin.telegramId };
    if (d.id) {
      const prev = await this.prisma.broadcast.findUniqueOrThrow({ where: { id: d.id } });
      if (prev.status !== 'DRAFT') throw Errors.notAllowed('Изменять можно только черновик');
    }
    const b = d.id ? await this.prisma.broadcast.update({ where: { id: d.id }, data }) : await this.prisma.broadcast.create({ data });
    await this.audit.admin(admin, d.id ? 'broadcasts.update' : 'broadcasts.create', b.id);
    return { broadcast: b, audience: await this.broadcasts.countSegment(d.segment) };
  }

  @Post('broadcasts/audience')
  @RequirePerm('broadcasts.manage')
  async audience(@Body() body: unknown) {
    return { count: await this.broadcasts.countSegment(SegmentSchema.parse(body)) };
  }

  @Post('broadcasts/:id/test')
  @RequirePerm('broadcasts.manage')
  test(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    return this.broadcasts.testSend(id, admin.telegramId);
  }

  // ================================================================ Премиум-эмодзи (библиотека редактора)

  @Get('emoji')
  @RequirePerm('content.edit')
  emojiList() {
    return this.emoji.list();
  }

  /** Добавить: ссылки на паки t.me/addemoji/…, <tg-emoji>, ID. */
  @Post('emoji')
  @RequirePerm('content.edit')
  async emojiAdd(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { text } = z.object({ text: z.string().min(1).max(20_000) }).parse(body);
    const r = await this.emoji.add(text, admin.telegramId);
    if (!r.addedPacks.length && !r.addedIds) throw Errors.validation(r.badPacks.length ? `Пак не найден: ${r.badPacks.join(', ')}${r.botEnabled ? '' : ' (бот не настроен)'}` : 'Не нашёл ни ссылки на пак, ни ID эмодзи');
    return { ...r, ...(await this.emoji.list()) };
  }

  @Post('emoji/remove')
  @RequirePerm('content.edit')
  async emojiRemove(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const what = z.object({ pack: z.string().max(64).optional(), id: z.string().max(30).optional() }).parse(body);
    await this.emoji.remove(what, admin.telegramId);
    return this.emoji.list();
  }

  /** Бот: юзернейм и включён ли инлайн-режим (нужен для постов в каналы с премиум-эмодзи). */
  @Get('bot-info')
  @RequirePerm('dashboard.view')
  botInfo() {
    const info = (this.telegram.isReady ? this.telegram.bot?.botInfo : undefined) as { username?: string; supports_inline_queries?: boolean } | undefined;
    return { enabled: this.telegram.enabled, username: info?.username ?? this.telegram.username ?? null, inline: Boolean(info?.supports_inline_queries) };
  }

  /** Прислать себе приветствие бота (как его увидит игрок). */
  @Post('welcome/test')
  @RequirePerm('content.edit')
  async welcomeTest(@CurrentAdmin() admin: AdminPrincipal) {
    const user = await this.prisma.user.findUnique({ where: { telegramId: admin.telegramId } });
    if (!user) throw Errors.validation('Сначала напишите боту /start со своего аккаунта');
    const r = await this.bot.sendWelcome(user.chatId ?? user.telegramId, user);
    return r.ok ? { ok: true, customEmojiDropped: r.customEmojiDropped } : { ok: false, error: r.description };
  }

  // ================================================================ Каналы бота

  @Get('chats')
  @RequirePerm('channels.edit')
  chatList() {
    return this.chats.list();
  }

  /** Добавить/обновить канал по @username или id (бот должен быть в нём). */
  @Post('chats')
  @RequirePerm('channels.edit')
  async chatAdd(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { chatId } = z.object({ chatId: z.string().min(2).max(70) }).parse(body);
    const chat = await this.chats.refresh(chatId);
    await this.audit.admin(admin, 'chats.add', chat.chatId);
    return chat;
  }

  // ================================================================ Название приложения

  /** Сменить имя бота (оно показывается в шапке Mini App) и короткое описание. */
  @Post('branding/apply')
  @RequirePerm('content.edit')
  async brandingApply(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { appName, shortDescription } = z.object({ appName: z.string().trim().min(1).max(64), shortDescription: z.string().max(120).optional() }).parse(body);
    await this.settings.update('branding', { appName }, admin.telegramId);
    let bot: { ok: boolean; error?: string } = { ok: false, error: 'Бот не настроен' };
    if (this.telegram.enabled) {
      try {
        await this.telegram.raw.setMyName({ name: appName });
        if (shortDescription !== undefined) await this.telegram.raw.setMyShortDescription({ short_description: shortDescription });
        bot = { ok: true };
      } catch (err) {
        const d = TelegramService.describe(err);
        bot = { ok: false, error: d.code === 429 ? `Telegram разрешает менять имя редко — попробуйте через ${d.retryAfter ?? 60} с` : d.description };
      }
    }
    await this.audit.admin(admin, 'branding.apply', null, { appName, bot });
    return { appName, bot };
  }

  @Post('broadcasts/:id/start')
  @RequirePerm('broadcasts.manage')
  @Critical()
  async start(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const b = await this.broadcasts.start(id);
    await this.audit.admin(admin, 'broadcasts.start', id, { total: b.total });
    return b;
  }

  @Post('broadcasts/:id/status')
  @RequirePerm('broadcasts.manage')
  async status(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { status } = z.object({ status: z.enum(['PAUSED', 'RUNNING', 'CANCELLED']) }).parse(body);
    const b = await this.broadcasts.setStatus(id, status);
    await this.audit.admin(admin, `broadcasts.${status.toLowerCase()}`, id);
    return b;
  }

  @Post('broadcasts/:id/duplicate')
  @RequirePerm('broadcasts.manage')
  async duplicate(@Param('id') id: string, @CurrentAdmin() admin: AdminPrincipal) {
    const b = await this.prisma.broadcast.findUniqueOrThrow({ where: { id } });
    return this.prisma.broadcast.create({ data: { title: `${b.title} (копия)`, text: b.text, parseMode: b.parseMode, mediaUrl: b.mediaUrl, mediaType: b.mediaType, buttonsJson: b.buttonsJson, segmentJson: b.segmentJson, sendDm: b.sendDm, targetChatsJson: b.targetChatsJson, createdBy: admin.telegramId } });
  }

  // ================================================================ 16. Поддержка

  @Get('support')
  @RequirePerm('support.manage')
  tickets(@Query('status') status?: string) {
    return this.prisma.supportTicket.findMany({ where: status ? { status } : {}, include: { user: { select: { telegramId: true, username: true, chatId: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  @Post('support/:id/reply')
  @RequirePerm('support.manage')
  async reply(@Param('id') id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { reply, close } = z.object({ reply: z.string().min(1).max(3000), close: z.boolean().default(false) }).parse(body);
    const t = await this.prisma.supportTicket.findUniqueOrThrow({ where: { id }, include: { user: true } });
    const res = await this.notify.toUser(t.user.chatId ?? t.user.telegramId, fill(await this.settings.text('bot.supportReply'), { reply }));
    await this.prisma.supportTicket.update({ where: { id }, data: { adminReply: reply, repliedBy: admin.telegramId, repliedAt: new Date(), status: close ? 'CLOSED' : 'ANSWERED' } });
    await this.audit.admin(admin, 'support.reply', id);
    return { delivered: res.ok };
  }

  @Post('support/:id/status')
  @RequirePerm('support.manage')
  async ticketStatus(@Param('id') id: string, @Body() body: unknown) {
    const { status } = z.object({ status: z.enum(['OPEN', 'ANSWERED', 'CLOSED']) }).parse(body);
    return this.prisma.supportTicket.update({ where: { id }, data: { status } });
  }

  // ================================================================ 17. Система

  @Get('system')
  @RequirePerm('system.manage')
  async system() {
    const env = loadEnv();
    const lastBackup = await this.prisma.systemMeta.findUnique({ where: { key: 'lastBackup' } });
    let dbOk = true;
    try {
      await this.prisma.reader.$queryRawUnsafe('SELECT 1');
    } catch {
      dbOk = false;
    }
    return {
      uptimeSec: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      node: process.version,
      features: features(env),
      kv: this.kv.mode,
      database: { ok: dbOk, provider: this.prisma.isSqlite ? 'sqlite' : 'postgresql' },
      bot: { enabled: this.telegram.enabled, username: this.telegram.username, ...this.bot.status },
      giftAccount: { configured: this.account.configured, connected: this.account.connected },
      giftQueue: await this.queue.stats(),
      broadcasts: await this.prisma.broadcast.count({ where: { status: 'RUNNING' } }),
      lastBackup: lastBackup ? JSON.parse(lastBackup.value) : null,
      backups: { local: await this.backup.listLocal(), s3: await this.storage.list('backups/').catch(() => []) },
    };
  }

  @Post('system/backup')
  @RequirePerm('system.manage')
  async runBackup(@CurrentAdmin() admin: AdminPrincipal) {
    const r = await this.lifecycle.track(this.backup.run('manual'));
    await this.audit.admin(admin, 'system.backup', null, r);
    return r;
  }

  @Post('system/maintenance')
  @RequirePerm('system.manage')
  async maintenance(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const { enabled, message } = z.object({ enabled: z.boolean(), message: z.string().max(500).optional() }).parse(body);
    const r = await this.settings.update('maintenance', { enabled, ...(message ? { message } : {}) }, admin.telegramId);
    await this.audit.admin(admin, enabled ? 'system.maintenance_on' : 'system.maintenance_off', null);
    return r;
  }

  /** Экспорт данных (JSON) — без секретов и сессии юзербота. */
  @Get('system/export/:what')
  @RequirePerm('export')
  async exportData(@Param('what') what: string, @CurrentAdmin() admin: AdminPrincipal) {
    await this.audit.admin(admin, 'system.export', what);
    switch (what) {
      case 'payments':
        return this.prisma.payment.findMany({ orderBy: { createdAt: 'desc' }, take: 50_000 });
      case 'withdrawals':
        return this.prisma.withdrawalRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 50_000 });
      case 'spins':
        return this.prisma.spin.findMany({ orderBy: { createdAt: 'desc' }, take: 50_000 });
      case 'settings':
        return this.prisma.setting.findMany();
      case 'prizes':
        return this.prisma.prize.findMany();
      default:
        throw Errors.notFound('Набор данных');
    }
  }
}
