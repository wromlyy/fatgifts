import { Injectable, Logger } from '@nestjs/common';
import type { Prize, User } from '@prisma/client';
import { pickFromTable, SpinResultDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { PlayerService } from './player.service';
import { WheelService, prizeDto } from './wheel.service';
import { CaptchaService } from '../captcha/captcha.service';
import { ChannelsService } from '../channels/channels.service';
import { RiskService } from '../risk/risk.service';
import { NftGateService } from '../risk/nft-gate.service';
import { EventsService } from '../common/events.service';
import { AuditService } from '../common/audit.service';
import { KeyedMutex, MutexBusyError } from '../common/mutex';
import { AppError, Errors } from '../common/errors';
import { securePpmRoll, secureInt } from '../common/crypto';
import { dayKey, yesterdayKey } from '../common/util';

type SpinSource = 'FREE' | 'PAID' | 'COINS' | 'BONUS' | 'EXCHANGE';

/**
 * Прокрут. Результат определяет сервер (crypto RNG), клиент лишь
 * анимирует колесо до sectorId. Защита: мьютекс на пользователя,
 * идемпотентный ключ, условное списание баланса в транзакции.
 */
@Injectable()
export class SpinService {
  private readonly logger = new Logger(SpinService.name);
  private readonly mutex = new KeyedMutex();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly player: PlayerService,
    private readonly wheel: WheelService,
    private readonly captcha: CaptchaService,
    private readonly channels: ChannelsService,
    private readonly risk: RiskService,
    private readonly nftGate: NftGateService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * mode: regular — обычная крутка (бесплатная раз в N часов, затем бонусные); premium — премиум-крутка за Stars (шанс ×N).
   * Без mode — как раньше: бесплатная → премиум → бонусные.
   */
  async spin(user: User, idempotencyKey: string, ctx: { ip: string | null; deviceHash: string | null }, mode?: 'regular' | 'premium'): Promise<SpinResultDto> {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(idempotencyKey)) throw Errors.validation('Некорректный ключ идемпотентности');
    const key = `${user.id}:${idempotencyKey}`;
    try {
      return await this.mutex.run(user.id, () => this.spinLocked(user.id, key, ctx, mode), { tryOnly: true });
    } catch (err) {
      if (err instanceof MutexBusyError) throw Errors.busy();
      throw err;
    }
  }

  private async replay(spinId: string, userId: string): Promise<SpinResultDto> {
    const spin = await this.prisma.spin.findUniqueOrThrow({ where: { id: spinId }, include: { prize: true, inventoryItem: true } });
    return {
      spinId: spin.id,
      sectorId: spin.sectorId ?? '',
      prize: prizeDto(spin.prize),
      coinsAwarded: spin.prize.type === 'COINS' ? spin.prize.coinsAmount : 0,
      capsAwarded: spin.prize.type === 'CAPS' ? Math.max(1, spin.prize.coinsAmount) : 0,
      collectibleId: spin.prize.type === 'CAPS' ? spin.prize.collectibleId ?? 'caps' : null,
      wheel: spin.sectorId ? ((await this.prisma.wheelSector.findUnique({ where: { id: spin.sectorId } }))?.wheel as 'REGULAR' | 'PREMIUM' | undefined) ?? 'REGULAR' : 'REGULAR',
      inventoryItemId: spin.inventoryItem?.id ?? null,
      me: await this.player.me(userId),
    };
  }

  private async spinLocked(userId: string, idempotencyKey: string, ctx: { ip: string | null; deviceHash: string | null }, mode?: 'regular' | 'premium'): Promise<SpinResultDto> {
    const existing = await this.prisma.spin.findUnique({ where: { idempotencyKey } });
    if (existing) return this.replay(existing.id, userId);

    let user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const now = new Date();

    // 1. Есть ли что крутить (до тяжёлых проверок)
    const freeAvailable = !user.nextFreeSpinAt || user.nextFreeSpinAt <= now;
    // Порядок: бесплатный → купленный за Stars (шанс ×N) → бонусный → из обмена подарка.
    const regular: SpinSource | null = freeAvailable ? 'FREE' : user.spinsBalance > 0 ? 'BONUS' : user.exchangeSpins > 0 ? 'EXCHANGE' : null;
    // Премиум-крутка: сначала купленные за Stars, иначе — за звёзды с баланса по цене из админки.
    const coinPrice = Math.max(0, (await this.settings.get('wheels')).premiumSpinCoins ?? 0);
    const premium: SpinSource | null = user.paidSpins > 0 ? 'PAID' : coinPrice > 0 && user.coins >= coinPrice ? 'COINS' : null;
    const source: SpinSource | null =
      mode === 'premium' ? premium : mode === 'regular' ? regular : freeAvailable ? 'FREE' : user.paidSpins > 0 ? 'PAID' : regular;
    if (!source)
      throw mode === 'premium'
        ? new AppError('NO_PREMIUM', coinPrice > 0 ? `Нужно ${coinPrice} звёзд на балансе или премиум-крутки за Telegram Stars` : 'Премиум-круток нет — их можно купить за Telegram Stars', 400)
        : Errors.noSpins();

    // 2. Риск-скоринг действия
    const assessment = await this.risk.assess(user, 'SPIN', { ip: ctx.ip, deviceHash: ctx.deviceHash });
    if (assessment.decision === 'BAN') throw Errors.banned();
    user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });

    // 3. Повторная капча (риск, каждый N-й, быстрые прокруты, смена устройства)
    const trigger = await this.captcha.spinTrigger(user);
    if (trigger) {
      if (!user.captchaRequired) await this.prisma.user.update({ where: { id: userId }, data: { captchaRequired: true } });
      throw Errors.captcha({ reason: trigger });
    }

    // 4. Обязательные подписки для прокрута
    const gate = await this.channels.gate(user, 'SPIN');
    if (!gate.ok) throw Errors.channels(gate);

    // 5. Шанс
    const chanceSettings = await this.settings.get('chance');
    const isPremium = source === 'PAID' || source === 'COINS';
    const { chance } = await this.player.chanceFor(user, { exchangeSpin: source === 'EXCHANGE', paidSpin: isPremium });
    const shadow = user.shadowBanned;
    const boosted = source !== 'EXCHANGE' && this.player.boostedLeft(user, chanceSettings.boostedSpinsPerDay, now) > 0;
    const freeInterval = (await this.settings.get('freeSpin')).intervalMinutes;
    // Премиум-крутка в режиме «два колеса» крутит премиум-колесо со своими призами.
    const wheelKind = await this.wheel.wheelFor(isPremium);

    const result = await this.prisma.$transaction(async (tx) => {
      // 5a. Атомарное списание
      if (source === 'FREE') {
        const r = await tx.user.updateMany({
          where: { id: userId, OR: [{ nextFreeSpinAt: null }, { nextFreeSpinAt: { lte: now } }] },
          data: { nextFreeSpinAt: new Date(now.getTime() + freeInterval * 60_000) },
        });
        if (r.count === 0) throw Errors.noSpins();
      } else if (source === 'PAID') {
        const r = await tx.user.updateMany({ where: { id: userId, paidSpins: { gte: 1 } }, data: { paidSpins: { decrement: 1 } } });
        if (r.count === 0) throw Errors.noSpins();
      } else if (source === 'COINS') {
        const r = await tx.user.updateMany({ where: { id: userId, coins: { gte: coinPrice } }, data: { coins: { decrement: coinPrice } } });
        if (r.count === 0) throw new AppError('NO_PREMIUM', `Нужно ${coinPrice} звёзд на балансе`, 400);
      } else if (source === 'BONUS') {
        const r = await tx.user.updateMany({ where: { id: userId, spinsBalance: { gte: 1 } }, data: { spinsBalance: { decrement: 1 } } });
        if (r.count === 0) throw Errors.noSpins();
      } else {
        const r = await tx.user.updateMany({ where: { id: userId, exchangeSpins: { gte: 1 } }, data: { exchangeSpins: { decrement: 1 } } });
        if (r.count === 0) throw Errors.noSpins();
      }

      // 5b. Розыгрыш. Под теневым баном подарки и NFT исключены из таблицы.
      const table = await this.wheel.table(chance.totalPpm, { excludeRegular: shadow, excludeNft: shadow, wheel: wheelKind });
      const roll = securePpmRoll();
      const picked = pickFromTable(table, roll);
      const { prizes } = await this.wheel.load();
      const sectors = await this.wheel.sectorsOf(wheelKind);
      let prize = prizes.find((p) => p.id === picked.prizeId)!;
      let originalPrizeId: string | null = null;

      const downgrade = async (reasons: string[]) => {
        const emptyPrize = prizes.find((p) => p.type === 'EMPTY' && sectors.some((s) => s.prizeId === p.id));
        if (!emptyPrize) throw new AppError('CONFIG', 'На колесе нет сектора «Пусто»', 500);
        await tx.auditEvent.create({
          data: { userId, type: prize.type === 'NFT' ? 'NFT_DOWNGRADE' : 'PRIZE_DOWNGRADE', severity: 'WARN', detailsJson: JSON.stringify({ prizeId: prize.id, reasons, roll }) },
        });
        originalPrizeId = prize.id;
        prize = emptyPrize;
      };

      // 5c. NFT-гейты
      if (prize.type === 'NFT') {
        const g = await this.nftGate.check(tx, user, prize);
        if (!g.allowed) await downgrade(g.reasons);
      }
      // 5d. Склад: условное списание остатка
      if (prize.stock !== null) {
        const r = await tx.prize.updateMany({ where: { id: prize.id, stock: { gt: 0 } }, data: { stock: { decrement: 1 } } });
        if (r.count === 0) await downgrade(['out_of_stock']);
      }

      // 5e. Сектор: случайный среди секторов этого приза
      const prizeSectors = sectors.filter((s) => s.prizeId === prize.id);
      const sector = prizeSectors.length ? prizeSectors[secureInt(0, prizeSectors.length)] : null;

      const isWin = prize.type !== 'EMPTY';
      const today = dayKey(now);
      const streak =
        user.lastStreakDay === today ? user.streakDays : user.lastStreakDay === yesterdayKey(now) ? user.streakDays + 1 : 1;
      const first = user.totalSpins === 0;

      const spin = await tx.spin.create({
        data: {
          userId,
          prizeId: prize.id,
          originalPrizeId,
          sectorId: sector?.id ?? null,
          source,
          boosted,
          chancePpm: chance.totalPpm,
          roll,
          riskScore: assessment.score,
          shadow,
          idempotencyKey,
        },
      });

      let inventoryItemId: string | null = null;
      let coinsAwarded = 0;
      let capsAwarded = 0;
      let collectibleId: string | null = null;
      if (prize.type === 'REAL' || prize.type === 'VIRTUAL' || prize.type === 'NFT') {
        const item = await tx.inventoryItem.create({ data: { userId, prizeId: prize.id, spinId: spin.id, source: 'SPIN' } });
        inventoryItemId = item.id;
      } else if (prize.type === 'COINS') {
        coinsAwarded = prize.coinsAmount;
      } else if (prize.type === 'CAPS') {
        // Количество кепок за сектор — поле coinsAmount приза (по умолчанию 1).
        capsAwarded = Math.max(1, prize.coinsAmount);
        collectibleId = prize.collectibleId ?? 'caps';
        await tx.userCollectible.upsert({
          where: { userId_collectibleId: { userId, collectibleId } },
          create: { userId, collectibleId, count: capsAwarded },
          update: { count: { increment: capsAwarded } },
        });
      }

      await tx.user.updateMany({
        where: { id: userId },
        data: {
          totalSpins: { increment: 1 },
          totalWins: isWin ? { increment: 1 } : undefined,
          coins: coinsAwarded ? { increment: coinsAwarded } : undefined,
          lastSpinAt: now,
          lastStreakDay: today,
          streakDays: streak,
          spinsSinceCaptcha: { increment: 1 },
          ...(boosted
            ? user.dailyBoostDay === today
              ? { dailyBoostUsed: { increment: 1 } }
              : { dailyBoostDay: today, dailyBoostUsed: 1 }
            : {}),
        },
      });

      return { spin, prize: prize as Prize, sectorId: sector?.id ?? '', inventoryItemId, coinsAwarded, capsAwarded, collectibleId, first };
    });

    if (result.prize.stock !== null) this.wheel.invalidate();
    this.events.emit('spin.created', {
      userId,
      spinId: result.spin.id,
      prizeType: result.prize.type,
      prizeId: result.prize.id,
      shadow,
      first: result.first,
    });
    this.logger.log({ msg: 'spin', userId, source, prize: result.prize.slug, chancePpm: chance.totalPpm, shadow });

    return {
      spinId: result.spin.id,
      sectorId: result.sectorId,
      prize: prizeDto(result.prize),
      coinsAwarded: result.coinsAwarded,
      capsAwarded: result.capsAwarded,
      collectibleId: result.collectibleId,
      wheel: wheelKind,
      inventoryItemId: result.inventoryItemId,
      me: await this.player.me(userId),
    };
  }
}
