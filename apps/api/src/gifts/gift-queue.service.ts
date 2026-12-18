import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { WithdrawalRequest } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { LifecycleService } from '../common/lifecycle.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { KvService } from '../common/kv.service';
import { secureInt } from '../common/crypto';
import { sleep, startOfUtcDay } from '../common/util';
import { GiftAccountService } from './gift-account.service';
import { GiftSender, ManualGiftSender, UserbotGiftSender } from './gift-sender';
import { WithdrawalService } from './withdrawal.service';
import { NotifyService } from '../bot/notify.service';

/**
 * Очередь отправки подарков. Состояние очереди — сами заявки в БД
 * (PENDING + nextAttemptAt), поэтому после рестарта она восстанавливается
 * без внешнего брокера. Строго одна отправка за раз.
 *
 * Защита от дублей: перед вызовом MTProto создаётся GiftDispatch с уникальным
 * dispatchKey и статусом SENDING. Если процесс упал во время отправки, при
 * старте такая заявка НЕ отправляется повторно автоматически, а уходит на
 * ручную проверку (подарок мог уйти).
 */
@Injectable()
export class GiftQueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(GiftQueueService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  private consecutiveErrors = 0;
  paused = false;
  current: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly lifecycle: LifecycleService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
    private readonly kv: KvService,
    private readonly account: GiftAccountService,
    readonly userbot: UserbotGiftSender,
    private readonly manual: ManualGiftSender,
    private readonly withdrawals: WithdrawalService,
    private readonly notify: NotifyService,
  ) {}

  async onModuleInit() {
    await this.recover();
    this.timer = setInterval(() => void this.tick(), 5_000);
    this.timer.unref();
  }

  async onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** Восстановление после рестарта. */
  async recover() {
    const sending = await this.prisma.giftDispatch.findMany({ where: { status: 'SENDING' } });
    for (const d of sending) {
      await this.prisma.giftDispatch.update({ where: { id: d.id }, data: { status: 'UNKNOWN', errorMessage: 'Процесс остановлен во время отправки', finishedAt: new Date() } });
      await this.prisma.withdrawalRequest.update({
        where: { id: d.withdrawalId },
        data: { status: 'PENDING', requiresManual: true, errorCode: 'INTERRUPTED', userMessage: 'Отправка проверяется, статус обновится автоматически' },
      });
      await this.audit.event('GIFT_DISPATCH_INTERRUPTED', { dispatchId: d.id, withdrawalId: d.withdrawalId }, { severity: 'CRITICAL' });
      this.events.emit('alert', { kind: 'gift_interrupted', text: `Отправка ${d.withdrawalId} прервана рестартом. Проверьте в аккаунте, ушёл ли подарок, и подтвердите вручную.` });
    }
    // PROCESSING без начатой отправки — безопасно вернуть в очередь.
    const r = await this.prisma.withdrawalRequest.updateMany({ where: { status: 'PROCESSING', dispatches: { none: { status: 'SENDING' } } }, data: { status: 'PENDING' } });
    if (r.count || sending.length) this.logger.warn({ msg: 'queue recovered', requeued: r.count, interrupted: sending.length });
  }

  async sender(): Promise<GiftSender> {
    const cfg = await this.settings.get('withdrawal');
    return cfg.senderMode === 'MANUAL' ? this.manual : this.userbot;
  }

  async stats() {
    const [pending, processing, manual, failedToday, sentToday] = await Promise.all([
      this.prisma.withdrawalRequest.count({ where: { status: 'PENDING', requiresManual: false } }),
      this.prisma.withdrawalRequest.count({ where: { status: 'PROCESSING' } }),
      this.prisma.withdrawalRequest.count({ where: { status: 'PENDING', requiresManual: true } }),
      this.prisma.withdrawalRequest.count({ where: { status: 'FAILED', updatedAt: { gte: startOfUtcDay() } } }),
      this.prisma.giftDispatch.count({ where: { status: 'SENT', finishedAt: { gte: startOfUtcDay() } } }),
    ]);
    return { pending, processing, manual, failedToday, sentToday, paused: this.paused, current: this.current, running: this.running };
  }

  private async limitsOk(): Promise<string | null> {
    const cfg = await this.settings.get('withdrawal');
    if (cfg.killSwitch) return 'kill_switch';
    if (!cfg.autoEnabled) return 'auto_disabled';
    if (this.paused) return 'paused';
    const minuteAgo = new Date(Date.now() - 60_000);
    const [lastMinute, today, total] = await Promise.all([
      this.prisma.giftDispatch.count({ where: { status: { in: ['SENT', 'SENDING'] }, startedAt: { gte: minuteAgo } } }),
      this.prisma.giftDispatch.count({ where: { status: 'SENT', finishedAt: { gte: startOfUtcDay() } } }),
      this.prisma.giftDispatch.count({ where: { status: 'SENT' } }),
    ]);
    if (lastMinute >= cfg.perMinuteLimit) return 'per_minute_limit';
    if (today >= cfg.dailyLimitGlobal) return 'daily_limit';
    if (total >= cfg.totalLimitGlobal) return 'total_limit';
    return null;
  }

  async tick() {
    if (this.running || this.stopped || this.lifecycle.isShuttingDown) return;
    this.running = true;
    try {
      const blocked = await this.limitsOk();
      if (blocked) return;
      const next = await this.prisma.withdrawalRequest.findFirst({
        where: { status: 'PENDING', requiresManual: false, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] },
        orderBy: { createdAt: 'asc' },
      });
      if (!next) return;
      const sender = await this.sender();
      if (sender.mode === 'USERBOT' && !this.account.connected) {
        await this.account.connect().catch(() => undefined);
        if (!this.account.connected) return;
      }
      // Пауза 3–10 с между отправками (антиспам со стороны Telegram).
      const cfg = await this.settings.get('withdrawal');
      await sleep(secureInt(cfg.pauseMinSec * 1000, cfg.pauseMaxSec * 1000 + 1));
      if (this.stopped || this.lifecycle.isShuttingDown) return;
      await this.lifecycle.track(this.process(next.id, sender, 'system'));
    } catch (err) {
      this.logger.error({ msg: 'queue tick failed', error: String((err as Error)?.message ?? err) });
    } finally {
      this.running = false;
    }
  }

  /** Обработка одной заявки. Используется и очередью, и ручной отправкой из админки. */
  async process(withdrawalId: string, sender: GiftSender, by: string): Promise<WithdrawalRequest | null> {
    const claim = await this.prisma.withdrawalRequest.updateMany({ where: { id: withdrawalId, status: 'PENDING' }, data: { status: 'PROCESSING', attempts: { increment: 1 } } });
    if (claim.count === 0) return null;
    this.current = withdrawalId;
    try {
      const w = await this.prisma.withdrawalRequest.findUniqueOrThrow({ where: { id: withdrawalId }, include: { user: true, prize: true } });
      const cfg = await this.settings.get('withdrawal');
      this.events.emit('withdrawal.updated', { withdrawalId, userId: w.userId, status: 'PROCESSING' });

      // Предотправочные проверки: каталог и баланс отправителя
      // NFT не из каталога: проверка каталога и баланса не нужна, передача сама проверит владение.
      const isNft = w.prize.type === 'NFT' && Boolean(w.prize.nftSlug && w.prize.nftNumber);
      const isVirtualProduct = w.prize.type === 'VIRTUAL';
      const isVirtualDelivery = isVirtualProduct && w.prize.withdrawMode === 'AUTO' && Boolean(w.prize.deliveryText?.trim());
      if (sender.mode === 'USERBOT' && !isNft && !isVirtualProduct) {
        const pre = await this.preflight(w.prize.telegramGiftId);
        if (pre) {
          if (pre.retry) return this.reschedule(w, pre.code, pre.message, pre.waitSec);
          return this.withdrawals.returnToInventory(w.id, 'FAILED', { errorCode: pre.code, userMessage: pre.userMessage, handledBy: by });
        }
      }

      const dispatch = await this.prisma.giftDispatch.create({
        data: { withdrawalId: w.id, attempt: w.attempts, dispatchKey: `${w.id}:${w.attempts}`, sender: isVirtualDelivery ? 'BOT_MESSAGE' : sender.mode, telegramGiftId: w.prize.telegramGiftId, status: 'SENDING', startedAt: new Date() },
      });
      const outcome = isVirtualDelivery
        ? await this.notify.toUser(w.user.chatId ?? w.user.telegramId, w.prize.deliveryText!.trim()).then((r) => r.ok
            ? ({ ok: true as const, stars: 0 })
            : ({ ok: false as const, manual: true as const, code: `BOT_${r.code}`, message: r.description, userMessage: 'Автоматическая выдача не удалась. Заявка передана администратору.' }))
        : isVirtualProduct
          ? ({ ok: false as const, manual: true as const, code: 'VIRTUAL_MANUAL', message: 'Для этого товара настроена ручная выдача.' })
          : await sender.send(w.user, w.prize, { message: cfg.giftMessage, hideName: cfg.hideSender });

      if (outcome.ok) {
        this.consecutiveErrors = 0;
        await this.prisma.$transaction([
          this.prisma.giftDispatch.update({ where: { id: dispatch.id }, data: { status: 'SENT', starsCost: outcome.stars, finishedAt: new Date() } }),
          this.prisma.withdrawalRequest.update({ where: { id: w.id }, data: { status: 'SENT', sentAt: new Date(), errorCode: null, userMessage: null, handledBy: by === 'system' ? null : by } }),
          this.prisma.inventoryItem.update({ where: { id: w.inventoryItemId }, data: { status: 'WITHDRAWN' } }),
        ]);
        // Уникальный NFT ушёл — второй раз его выиграть нельзя.
        if (isNft) await this.prisma.prize.update({ where: { id: w.prizeId }, data: { stock: 0, enabled: false } });
        this.events.emit('withdrawal.updated', { withdrawalId: w.id, userId: w.userId, status: 'SENT' });
        void this.account.refreshBalance().then((b) => this.checkLowBalance(b)).catch(() => undefined);
        return null;
      }

      await this.prisma.giftDispatch.update({ where: { id: dispatch.id }, data: { status: 'FAILED', errorCode: outcome.code, errorMessage: outcome.message.slice(0, 500), finishedAt: new Date() } });
      if ('manual' in outcome) {
        if (isNft || isVirtualProduct) {
          this.logger.warn({ msg: 'prize needs manual fulfillment', withdrawalId: w.id, code: outcome.code, error: outcome.message.slice(0, 200) });
          await this.audit.event(isNft ? 'NFT_MANUAL_TRANSFER' : 'VIRTUAL_MANUAL_DELIVERY', { withdrawalId: w.id, prizeId: w.prizeId, userId: w.userId, code: outcome.code });
          this.events.emit('alert', { kind: `manual_fulfillment_${w.id}`, text: `${isNft ? '💎 NFT' : '📦 Товар'} «${w.prize.name}» нужно выдать вручную игроку ${w.user.username ? '@' + w.user.username : w.user.telegramId}: ${outcome.message.slice(0, 120)}` });
        }
        return this.prisma.withdrawalRequest.update({ where: { id: w.id }, data: { status: 'PENDING', requiresManual: true, attempts: { decrement: 1 }, ...(outcome.userMessage ? { errorCode: outcome.code, userMessage: outcome.userMessage } : {}) } });
      }
      await this.trackErrors(outcome.code);
      if (outcome.retry) return this.reschedule(w, outcome.code, outcome.message, outcome.waitSec);
      return this.withdrawals.returnToInventory(w.id, 'FAILED', { errorCode: outcome.code, userMessage: outcome.userMessage, handledBy: by });
    } finally {
      this.current = null;
    }
  }

  private async preflight(giftId: string | null): Promise<{ retry: true; code: string; message: string; waitSec?: number } | { retry: false; code: string; userMessage: string } | null> {
    if (!giftId) return { retry: false, code: 'GIFT_NOT_MAPPED', userMessage: 'подарок временно нельзя вывести' };
    try {
      const catalog = await this.account.catalog();
      const gift = catalog.find((g) => g.id === giftId);
      if (!gift || gift.soldOut) return { retry: false, code: 'STARGIFT_SOLD_OUT', userMessage: 'этот подарок закончился в каталоге Telegram' };
      const balance = await this.account.refreshBalance();
      if (balance < gift.stars) {
        await this.checkLowBalance(balance, true);
        return { retry: true, code: 'BALANCE_TOO_LOW', message: `balance ${balance} < ${gift.stars}`, waitSec: 15 * 60 };
      }
      return null;
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      const flood = /FLOOD_WAIT_(\d+)/.exec(msg);
      return { retry: true, code: flood ? 'FLOOD_WAIT' : 'PREFLIGHT_FAILED', message: msg, waitSec: flood ? Number(flood[1]) : undefined };
    }
  }

  /** Экспоненциальный backoff: 30 с · 2^n, не больше часа; FloodWait — ровно сколько просит Telegram. */
  private async reschedule(w: WithdrawalRequest, code: string, message: string, waitSec?: number) {
    const cfg = await this.settings.get('withdrawal');
    if (w.attempts >= cfg.maxAttempts && code !== 'FLOOD_WAIT' && code !== 'BALANCE_TOO_LOW') {
      return this.withdrawals.returnToInventory(w.id, 'FAILED', { errorCode: code, userMessage: 'не удалось отправить подарок после нескольких попыток' });
    }
    const delay = waitSec ? waitSec + 5 : Math.min(3600, 30 * 2 ** Math.max(0, w.attempts - 1));
    this.logger.warn({ msg: 'gift retry scheduled', withdrawalId: w.id, code, delaySec: delay, error: message.slice(0, 200) });
    return this.prisma.withdrawalRequest.update({ where: { id: w.id }, data: { status: 'PENDING', errorCode: code, nextAttemptAt: new Date(Date.now() + delay * 1000) } });
  }

  private async trackErrors(code: string) {
    this.consecutiveErrors++;
    if (this.consecutiveErrors >= 5 && (await this.kv.setNx('alert:gift-errors', '1', 1800))) {
      this.events.emit('alert', { kind: 'gift_errors', text: `Серия ошибок отправки подарков (${this.consecutiveErrors} подряд), последняя: ${code}` });
    }
  }

  private async checkLowBalance(balance: number, force = false) {
    const cfg = await this.settings.get('withdrawal');
    if ((balance < cfg.lowStarsAlert || force) && (await this.kv.setNx('alert:low-stars', '1', 3 * 3600))) {
      this.events.emit('alert', { kind: 'low_stars', text: `Мало Stars на подарочном аккаунте: ${balance}. Пополните баланс.` });
    }
  }
}
