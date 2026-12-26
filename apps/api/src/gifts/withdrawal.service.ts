import { Injectable, Logger } from '@nestjs/common';
import type { User, WithdrawalRequest } from '@prisma/client';
import { WithdrawalDto, WithdrawalStatusLabel, WithdrawalStatus } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { ChannelsService } from '../channels/channels.service';
import { RiskService } from '../risk/risk.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { KeyedMutex, MutexBusyError } from '../common/mutex';
import { Errors } from '../common/errors';
import { dayKey, startOfUtcDay } from '../common/util';
import { prizeDto } from '../game/wheel.service';

export interface CheckResult {
  name: string;
  ok: boolean;
  detail?: string;
}

/**
 * Заявки на вывод. Авто-проверки при создании; отправку выполняет очередь
 * (GiftQueueService). Админ не участвует, но может приостановить/отменить/отправить вручную.
 */
@Injectable()
export class WithdrawalService {
  private readonly logger = new Logger(WithdrawalService.name);
  private readonly mutex = new KeyedMutex();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly channels: ChannelsService,
    private readonly risk: RiskService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  toDto(w: WithdrawalRequest & { prize: Parameters<typeof prizeDto>[0] }): WithdrawalDto {
    return {
      id: w.id,
      status: w.status,
      statusLabel: WithdrawalStatusLabel[w.status as WithdrawalStatus] ?? w.status,
      userMessage: w.userMessage,
      createdAt: w.createdAt.toISOString(),
      sentAt: w.sentAt?.toISOString() ?? null,
      prize: prizeDto(w.prize),
    };
  }

  async history(userId: string) {
    const list = await this.prisma.withdrawalRequest.findMany({ where: { userId }, include: { prize: true }, orderBy: { createdAt: 'desc' }, take: 50 });
    return list.map((w) => this.toDto(w));
  }

  private async activeDays(userId: string): Promise<number> {
    const spins = await this.prisma.spin.findMany({ where: { userId }, select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 2000 });
    return new Set(spins.map((s) => dayKey(s.createdAt))).size;
  }

  async request(user: User, itemId: string, idempotencyKey: string, ctx: { ip: string | null; deviceHash: string | null }) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(idempotencyKey)) throw Errors.validation('Некорректный ключ');
    try {
      return await this.mutex.run(`wd:${user.id}`, () => this.requestLocked(user.id, itemId, `${user.id}:${idempotencyKey}`, ctx), { tryOnly: true });
    } catch (e) {
      if (e instanceof MutexBusyError) throw Errors.busy();
      throw e;
    }
  }

  private async requestLocked(userId: string, itemId: string, key: string, ctx: { ip: string | null; deviceHash: string | null }) {
    const dup = await this.prisma.withdrawalRequest.findUnique({ where: { idempotencyKey: key }, include: { prize: true } });
    if (dup) return this.toDto(dup);

    let user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const cfg = await this.settings.get('withdrawal');
    const item = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, userId }, include: { prize: true } });
    if (!item || item.status !== 'OWNED') throw Errors.notFound('Подарок');
    if (!item.prize.withdrawable) throw Errors.withdrawDenied('Вывод этого подарка сейчас выключен');

    // Первый вывод — всегда через свежую капчу.
    const previous = await this.prisma.withdrawalRequest.count({ where: { userId } });
    if (previous === 0) {
      const recent = await this.prisma.captcha.findFirst({
        where: { userId, trigger: 'FIRST_WITHDRAWAL', solvedAt: { gte: new Date(Date.now() - 15 * 60_000) } },
      });
      if (!recent) throw Errors.captcha({ reason: 'FIRST_WITHDRAWAL' });
    }

    const gate = await this.channels.gate(user, 'WITHDRAWAL');
    if (!gate.ok) throw Errors.channels(gate);

    const assessment = await this.risk.assess(user, 'WITHDRAW', ctx);
    user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.captchaRequired) throw Errors.captcha({ reason: 'HIGH_RISK' });

    const now = new Date();
    const ageDays = (now.getTime() - user.createdAt.getTime()) / 86_400_000;
    const [todayCount, activeDays, purchases] = await Promise.all([
      this.prisma.withdrawalRequest.count({ where: { userId, createdAt: { gte: startOfUtcDay(now) }, status: { notIn: ['REJECTED', 'FAILED'] } } }),
      this.activeDays(userId),
      this.prisma.payment.count({ where: { userId, status: 'PAID' } }),
    ]);

    const checks: CheckResult[] = [
      { name: 'not_banned', ok: user.status !== 'BANNED' },
      { name: 'withdraw_not_blocked', ok: !user.withdrawBlocked },
      { name: 'captcha_passed', ok: Boolean(user.captchaPassedAt) && !user.captchaRequired },
      { name: 'channels', ok: gate.ok },
      { name: 'item_owned', ok: true },
      { name: 'daily_limit', ok: todayCount < cfg.dailyLimitPerUser, detail: `${todayCount}/${cfg.dailyLimitPerUser}` },
      { name: 'account_age', ok: ageDays >= cfg.minAccountAgeDays, detail: `${ageDays.toFixed(1)}/${cfg.minAccountAgeDays} дн` },
      { name: 'min_spins', ok: user.totalSpins >= cfg.minSpins, detail: `${user.totalSpins}/${cfg.minSpins}` },
      { name: 'active_days', ok: activeDays >= cfg.minActiveDays, detail: `${activeDays}/${cfg.minActiveDays}` },
      { name: 'risk', ok: assessment.score <= cfg.maxRiskScore, detail: `${assessment.score}/${cfg.maxRiskScore}` },
    ];
    if (cfg.requirePurchaseForFirst && previous === 0) {
      checks.push({ name: 'purchase_or_age', ok: purchases > 0 || ageDays >= cfg.firstWithoutPurchaseAfterDays, detail: `${purchases} покупок` });
    }

    const failed = checks.filter((c) => !c.ok);
    // Пользователю показываем понятные причины, но не раскрываем антифрод-детали.
    const publicReasons: Record<string, string> = {
      daily_limit: 'Лимит выводов на сегодня исчерпан',
      account_age: `Вывод доступен через ${Math.ceil(cfg.minAccountAgeDays - ageDays)} дн. после регистрации`,
      min_spins: `Сделайте ещё ${cfg.minSpins - user.totalSpins} прокрутов`,
      active_days: `Нужно заходить хотя бы ${cfg.minActiveDays} разных дня`,
      purchase_or_age: 'Первый вывод доступен после покупки прокрутов или позже',
      captcha_passed: 'Пройдите проверку',
    };
    const hardFail = failed.find((f) => f.name in publicReasons);
    if (hardFail) {
      await this.audit.event('WITHDRAW_DENIED', { itemId, checks: failed }, { userId });
      throw Errors.withdrawDenied(publicReasons[hardFail.name], { check: hardFail.name });
    }

    // Подозрительные (риск, бан, блок) не отклоняются явно, а уходят на ручную модерацию.
    const suspicious = failed.length > 0 || user.shadowBanned;
    // NFT (уникальный подарок) и призы без telegramGiftId автоматически не отправить — их выдаёт админ.
    const manual = suspicious || item.prize.type === 'NFT' || !item.prize.telegramGiftId || item.prize.starCost > cfg.manualAboveStars || !cfg.autoEnabled || cfg.senderMode === 'MANUAL';

    const w = await this.prisma.$transaction(async (tx) => {
      const r = await tx.inventoryItem.updateMany({ where: { id: itemId, status: 'OWNED' }, data: { status: 'WITHDRAWING' } });
      if (r.count === 0) throw Errors.notAllowed('Подарок уже выводится');
      return tx.withdrawalRequest.create({
        data: {
          userId,
          inventoryItemId: itemId,
          prizeId: item.prizeId,
          idempotencyKey: key,
          requiresManual: manual,
          checksJson: JSON.stringify({ checks, risk: assessment.score, signals: assessment.signals.map((s) => s.name) }),
          userMessage: manual ? 'Заявка на проверке, обычно это занимает до 24 часов' : null,
        },
        include: { prize: true },
      });
    });

    if (suspicious) {
      this.events.emit('alert', { kind: 'suspicious_withdrawal', text: `Подозрительный вывод: ${item.prize.name}, пользователь ${user.telegramId}, риск ${assessment.score}, проверки: ${failed.map((f) => f.name).join(', ') || 'shadow'}` });
    }
    this.events.emit('withdrawal.updated', { withdrawalId: w.id, userId, status: w.status });
    return this.toDto(w);
  }

  /** Одобрение в личке: автоматическая очередь или закрепление ручной выдачи за админом. */
  async approveReview(id: string, handledBy: string): Promise<'queued' | 'manual' | false> {
    const w = await this.prisma.withdrawalRequest.findUnique({ where: { id }, include: { prize: true } });
    if (!w || w.status !== 'PENDING' || !w.requiresManual) return false;
    if (w.errorCode === 'INTERRUPTED') throw Errors.notAllowed('Сначала проверьте результат предыдущей отправки в админке');
    const cfg = await this.settings.get('withdrawal');
    const manual = !cfg.autoEnabled || cfg.senderMode !== 'USERBOT' || !(w.prize.type === 'NFT' ? w.prize.nftSlug : w.prize.telegramGiftId);
    if (w.handledBy && w.handledBy !== handledBy) return false;
    const updated = await this.prisma.withdrawalRequest.updateMany({
      where: { id, status: 'PENDING', requiresManual: true, handledBy: w.handledBy },
      data: {
        requiresManual: manual, nextAttemptAt: null, handledBy,
        userMessage: manual ? 'Заявка принята администратором. Ожидает ручной выдачи' : 'Заявка одобрена и ожидает отправки',
      },
    });
    return updated.count ? (manual ? 'manual' : 'queued') : false;
  }

  /** Администратор подтверждает фактическую ручную отправку подарка через Telegram. */
  async completeManualReview(id: string, handledBy: string) {
    const w = await this.prisma.$transaction(async (tx) => {
      const row = await tx.withdrawalRequest.findUnique({ where: { id } });
      if (!row || row.status !== 'PENDING' || !row.requiresManual || row.handledBy !== handledBy || row.errorCode === 'INTERRUPTED') return null;
      const now = new Date();
      const updated = await tx.withdrawalRequest.updateMany({
        where: { id, status: 'PENDING', requiresManual: true, handledBy },
        data: { status: 'SENT', sentAt: now, requiresManual: false, userMessage: null },
      });
      if (!updated.count) return null;
      const item = await tx.inventoryItem.updateMany({ where: { id: row.inventoryItemId, status: 'WITHDRAWING' }, data: { status: 'WITHDRAWN' } });
      if (!item.count) throw Errors.notAllowed('Подарок уже обработан');
      await tx.giftDispatch.create({
        data: { withdrawalId: id, attempt: row.attempts + 1, dispatchKey: `${id}:bot-manual`, sender: 'MANUAL', status: 'SENT', starsCost: 0, startedAt: now, finishedAt: now },
      });
      return row;
    });
    if (w) this.events.emit('withdrawal.updated', { withdrawalId: id, userId: w.userId, status: 'SENT' });
    return Boolean(w);
  }

  /** Возврат подарка в копилку (ошибка отправки, отмена админом). */
  async returnToInventory(withdrawalId: string, status: 'FAILED' | 'REJECTED', data: { errorCode?: string; userMessage?: string; rejectReason?: string; handledBy?: string }, reviewOnly = false) {
    const w = await this.prisma.$transaction(async (tx) => {
      const w = await tx.withdrawalRequest.findUnique({ where: { id: withdrawalId } });
      if (!w || !['PENDING', 'PROCESSING'].includes(w.status)) return null;
      if (reviewOnly && (w.status !== 'PENDING' || !w.requiresManual || w.errorCode === 'INTERRUPTED' || (w.handledBy && w.handledBy !== data.handledBy))) return null;
      const updated = await tx.withdrawalRequest.updateMany({
        where: { id: withdrawalId, status: w.status, ...(reviewOnly ? { requiresManual: true, handledBy: w.handledBy } : {}) },
        data: { status, ...data },
      });
      if (updated.count === 0) return null;
      await tx.inventoryItem.updateMany({ where: { id: w.inventoryItemId, status: 'WITHDRAWING' }, data: { status: 'OWNED' } });
      return { ...w, status, ...data };
    });
    if (w) this.events.emit('withdrawal.updated', { withdrawalId, userId: w.userId, status });
    return w;
  }

  async markReceived(withdrawalId: string, userId: string) {
    const r = await this.prisma.withdrawalRequest.updateMany({ where: { id: withdrawalId, userId, status: 'SENT' }, data: { status: 'RECEIVED', receivedAt: new Date() } });
    if (r.count === 0) throw Errors.notAllowed('Нельзя подтвердить эту заявку');
    this.events.emit('withdrawal.updated', { withdrawalId, userId, status: 'RECEIVED' });
  }
}
