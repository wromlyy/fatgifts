import { Injectable } from '@nestjs/common';
import type { User } from '@prisma/client';
import { InventoryItemDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { KeyedMutex, MutexBusyError } from '../common/mutex';
import { Errors } from '../common/errors';
import { prizeDto } from './wheel.service';

/**
 * Копилка: обмен подарка на внутренние звёзды или прокруты, покупка подарка за звёзды.
 * Все операции — условные updateMany в транзакции (нет двойного обмена).
 */
@Injectable()
export class InventoryService {
  private readonly mutex = new KeyedMutex();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  private locked<T>(userId: string, fn: () => Promise<T>) {
    return this.mutex.run(`inv:${userId}`, fn, { tryOnly: true }).catch((e) => {
      if (e instanceof MutexBusyError) throw Errors.busy();
      throw e;
    });
  }

  async list(userId: string): Promise<InventoryItemDto[]> {
    const items = await this.prisma.inventoryItem.findMany({
      where: { userId, status: { in: ['OWNED', 'WITHDRAWING'] } },
      include: { prize: true },
      orderBy: { createdAt: 'desc' },
    });
    return items.map((i) => ({ id: i.id, status: i.status, createdAt: i.createdAt.toISOString(), prize: prizeDto(i.prize) }));
  }

  /** Каталог копилки: подарки, которые можно забрать за звёзды. */
  async catalog() {
    const prizes = await this.prisma.prize.findMany({
      where: {
        enabled: true,
        type: { in: ['REAL', 'VIRTUAL', 'NFT'] },
        AND: [
          { OR: [{ coinValue: { gt: 0 } }, { starCost: { gt: 0 } }] },
          { OR: [{ stock: null }, { stock: { gt: 0 } }] },
        ],
      },
      orderBy: [{ coinValue: 'asc' }, { sortOrder: 'asc' }],
    });
    return prizes.map(prizeDto);
  }

  async exchangeForCoins(user: User, itemId: string) {
    return this.locked(user.id, async () => {
      return this.prisma.$transaction(async (tx) => {
        const item = await tx.inventoryItem.findFirst({ where: { id: itemId, userId: user.id }, include: { prize: true } });
        if (!item) throw Errors.notFound('Подарок');
        if (item.prize.coinValue <= 0) throw Errors.notAllowed('Этот приз нельзя обменять');
        const r = await tx.inventoryItem.updateMany({ where: { id: itemId, status: 'OWNED' }, data: { status: 'EXCHANGED_COINS' } });
        if (r.count === 0) throw Errors.notAllowed('Подарок уже использован');
        await tx.user.update({ where: { id: user.id }, data: { coins: { increment: item.prize.coinValue } } });
        return { coins: item.prize.coinValue };
      });
    });
  }

  async exchangeForSpins(user: User, itemId: string) {
    const economy = await this.settings.get('economy');
    return this.locked(user.id, async () => {
      return this.prisma.$transaction(async (tx) => {
        const item = await tx.inventoryItem.findFirst({ where: { id: itemId, userId: user.id }, include: { prize: true } });
        if (!item) throw Errors.notFound('Подарок');
        const spins = Math.max(1, Math.floor(item.prize.coinValue / Math.max(1, economy.coinsPerExchangeSpin))) * economy.spinsPerGiftExchange;
        const r = await tx.inventoryItem.updateMany({ where: { id: itemId, status: 'OWNED' }, data: { status: 'EXCHANGED_SPINS' } });
        if (r.count === 0) throw Errors.notAllowed('Подарок уже использован');
        await tx.user.update({ where: { id: user.id }, data: { exchangeSpins: { increment: spins } } });
        return { spins };
      });
    });
  }

  /** Забрать подарок за внутренние звёзды. Ключ идемпотентности не даёт создать дубль. */
  async buyWithCoins(user: User, prizeId: string, idempotencyKey: string) {
    const key = `buy:${user.id}:${idempotencyKey}`;
    const existing = await this.prisma.inventoryItem.findUnique({ where: { idemKey: key } });
    if (existing) return { itemId: existing.id, duplicate: true };
    return this.locked(user.id, async () => {
      return this.prisma.$transaction(async (tx) => {
        const prize = await tx.prize.findUnique({ where: { id: prizeId } });
        if (!prize || !prize.enabled || prize.coinValue <= 0 || !['REAL', 'VIRTUAL', 'NFT'].includes(prize.type)) throw Errors.notFound('Подарок');
        if (prize.stock !== null) {
          const s = await tx.prize.updateMany({ where: { id: prizeId, stock: { gt: 0 } }, data: { stock: { decrement: 1 } } });
          if (s.count === 0) throw Errors.notAllowed('Подарок закончился');
        }
        const r = await tx.user.updateMany({ where: { id: user.id, coins: { gte: prize.coinValue } }, data: { coins: { decrement: prize.coinValue } } });
        if (r.count === 0) throw Errors.notAllowed('Недостаточно звёзд');
        const item = await tx.inventoryItem.create({ data: { userId: user.id, prizeId, source: 'EXCHANGE', idemKey: key } });
        return { itemId: item.id, duplicate: false };
      });
    });
  }

  /** Сколько Stars не хватает до подарка. */
  async topupQuote(user: User, prizeId: string) {
    const economy = await this.settings.get('economy');
    const prize = await this.prisma.prize.findUnique({ where: { id: prizeId } });
    if (!prize || !prize.enabled || prize.coinValue <= 0) throw Errors.notFound('Подарок');
    const missingCoins = Math.max(0, prize.coinValue - user.coins);
    const stars = Math.ceil(missingCoins / Math.max(1, economy.coinsPerStar));
    return { prize, missingCoins, stars };
  }
}
