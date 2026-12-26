import { Injectable } from '@nestjs/common';
import type { Collectible, Prisma, User } from '@prisma/client';
import type { CollectibleDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { Cached } from '../common/cached';
import { Errors } from '../common/errors';
import { KeyedMutex, MutexBusyError } from '../common/mutex';
import { prizeDto } from './wheel.service';

/** Картинка коллекции: премиум-эмодзи (через бота) или запасная кепка. */
export const collectibleIcon = (c: Pick<Collectible, 'id' | 'emojiId'>) => (c.emojiId ? `/api/emoji/${c.emojiId}` : '/prizes/cap.svg');

/**
 * Коллекции — призы «как кепки»: выпадают на колесе (приз типа CAPS со ссылкой на коллекцию),
 * копятся у игрока, N штук меняются на подарок. Админ создаёт свои: название, эмодзи, сколько собрать, награда.
 */
@Injectable()
export class CollectiblesService {
  private readonly mutex = new KeyedMutex();

  constructor(private readonly prisma: PrismaService) {}

  /** Общая для всех часть: сами коллекции, их награды и что есть на колёсах. */
  private readonly shared = new Cached(5_000, async () => {
    const [list, caps] = await Promise.all([
      this.prisma.collectible.findMany({ where: { enabled: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.prize.findMany({ where: { type: 'CAPS', enabled: true, sectors: { some: { enabled: true } } }, select: { collectibleId: true } }),
    ]);
    const rewards = await this.prisma.prize.findMany({ where: { id: { in: list.map((c) => c.rewardPrizeId).filter(Boolean) as string[] } } });
    return { list, rewards: new Map(rewards.map((p) => [p.id, p])), onWheel: new Set(caps.map((p) => p.collectibleId ?? 'caps')) };
  });

  invalidate() {
    this.shared.invalidate();
  }

  async forUser(userId: string): Promise<CollectibleDto[]> {
    const [{ list, rewards, onWheel }, owned] = await Promise.all([this.shared.get(), this.prisma.userCollectible.findMany({ where: { userId } })]);
    const counts = new Map(owned.map((o) => [o.collectibleId, o.count]));
    // Коллекции, которых нет ни на одном колесе и нет у игрока, не показываем — чтобы не путать.
    return list
      .filter((c) => onWheel.has(c.id) || (counts.get(c.id) ?? 0) > 0)
      .map((c) => {
        const reward = c.rewardPrizeId ? rewards.get(c.rewardPrizeId) : null;
        return { id: c.id, name: c.name, emojiId: c.emojiId, iconUrl: collectibleIcon(c), count: counts.get(c.id) ?? 0, target: Math.max(1, c.target), reward: reward && reward.enabled ? prizeDto(reward) : null };
      });
  }

  /** Обмен N штук на подарок. Идемпотентно по ключу; без ухода в минус. */
  async claim(user: User, collectibleId: string, idempotencyKey: string) {
    const key = `col:${user.id}:${idempotencyKey}`;
    const existing = await this.prisma.inventoryItem.findUnique({ where: { idemKey: key } });
    if (existing) return { itemId: existing.id, duplicate: true, prize: null };
    try {
      return await this.mutex.run(`col:${user.id}`, () =>
        this.prisma.$transaction(async (tx) => {
          const c = await tx.collectible.findUnique({ where: { id: collectibleId } });
          if (!c || !c.enabled) throw Errors.notFound('Коллекция');
          const prize = c.rewardPrizeId ? await tx.prize.findUnique({ where: { id: c.rewardPrizeId } }) : null;
          if (!prize || !prize.enabled) throw Errors.notAllowed(`Подарок за «${c.name}» сейчас недоступен`);
          if (prize.stock !== null) {
            const s = await tx.prize.updateMany({ where: { id: prize.id, stock: { gt: 0 } }, data: { stock: { decrement: 1 } } });
            if (s.count === 0) throw Errors.notAllowed('Подарок закончился');
          }
          const target = Math.max(1, c.target);
          const r = await tx.userCollectible.updateMany({ where: { userId: user.id, collectibleId: c.id, count: { gte: target } }, data: { count: { decrement: target } } });
          if (r.count === 0) throw Errors.notAllowed(`Нужно собрать ${target} — ${c.name.toLowerCase()} выпадают на колесе`);
          const item = await tx.inventoryItem.create({ data: { userId: user.id, prizeId: prize.id, source: 'CAPS', idemKey: key } });
          return { itemId: item.id, duplicate: false, prize: prizeDto(prize) };
        }),
      { tryOnly: true },
      );
    } catch (e) {
      if (e instanceof MutexBusyError) throw Errors.busy();
      throw e;
    }
  }

  /** Начислить/списать N штук игрокам по условию (без ухода в минус). Возвращает число изменённых. */
  async grant(where: Prisma.UserWhereInput, collectibleId: string, count: number): Promise<number> {
    if (!count) return 0;
    const c = await this.prisma.collectible.findUnique({ where: { id: collectibleId } });
    if (!c) throw Errors.validation('Коллекция не найдена');
    let cursor: string | undefined;
    let changed = 0;
    for (;;) {
      const users = await this.prisma.user.findMany({ where, select: { id: true }, take: 500, orderBy: { id: 'asc' }, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });
      if (!users.length) break;
      cursor = users[users.length - 1].id;
      if (count > 0) {
        await this.prisma.$transaction(users.map((u) => this.prisma.userCollectible.upsert({ where: { userId_collectibleId: { userId: u.id, collectibleId } }, create: { userId: u.id, collectibleId, count }, update: { count: { increment: count } } })));
        changed += users.length;
      } else {
        const r = await this.prisma.userCollectible.updateMany({ where: { collectibleId, userId: { in: users.map((u) => u.id) }, count: { gte: -count } }, data: { count: { increment: count } } });
        changed += r.count;
      }
    }
    return changed;
  }
}
