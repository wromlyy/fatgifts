import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { z } from 'zod';
import { upgradeChance, upgradeProblem, type RoadGift, type UpgradeGame, type UpgradeState } from '@fw/shared';
import { CurrentUser, UserGuard } from '../auth/guards';
import { Errors } from '../common/errors';
import { KeyedMutex } from '../common/mutex';
import { RateLimit } from '../common/rate-limit';
import { assertCanPlay } from '../game/limits';
import { upgradeRoll } from '../game/upgrade-fair';
import { hashSeed, newSeed } from '../giveaways/fair';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

const id = z.string().min(1).max(64);
const Play = z.object({
  key: z.string().min(8).max(64),
  /** Хеш, который видел игрок: игра идёт только по этому ключу сервера. */
  hash: z.string().length(64),
  stake: z.number().int().positive(),
  /** Предмет инвентаря, если ставят подарок. */
  gift: id.optional(),
  /** Цена цели в звёздах; с target — цена этого подарка. */
  value: z.number().int().positive(),
  target: id.optional(),
  /** Шанс, который видел игрок: если правила сменились, ставка не принимается. */
  chance: z.number().positive(),
});

/** seed — ключ следующей игры, наружу уходит только его хеш. */
type Saved = { seed: string; last: UpgradeGame | null; history: UpgradeState['history'] };
type Tx = Prisma.TransactionClient;

/** Состояние игрока — одна строка SystemMeta, меняется вместе с балансом и инвентарём. */
@Controller('upgrade')
@UseGuards(UserGuard)
export class UpgradeController {
  private lock = new KeyedMutex();
  constructor(private db: PrismaService, private settings: SettingsService) {}

  @Get()
  @RateLimit({ limit: 60, windowSec: 60 })
  state(@CurrentUser() user: User) {
    return this.change(user);
  }

  @Post('play')
  @RateLimit({ limit: 40, windowSec: 60 })
  async play(@CurrentUser() user: User, @Body() body: unknown) {
    const bet = Play.parse(body);
    await assertCanPlay(this.db, this.settings, user);
    const rules = await this.settings.get('upgrade');
    return this.change(user, async (tx, saved) => {
      // Повтор после обрыва связи возвращает уже сыгранную игру.
      if (saved.last?.id === bet.key || saved.history.some((h) => h.id === bet.key)) return;
      if (!rules.enabled) throw Errors.validation('Игра временно выключена');
      if (bet.hash !== hashSeed(saved.seed)) throw Errors.validation('Игра обновилась. Попробуйте ещё раз');
      const problem = upgradeProblem(bet.stake, bet.value, rules);
      if (problem) throw Errors.validation(problem);
      const displayChance = upgradeChance(bet.stake, bet.value, rules);
      // Логарифмы в разных браузерах расходятся в последнем знаке.
      if (Math.abs(displayChance - bet.chance) > 0.001) throw Errors.validation('Шанс обновился. Проверьте ставку');
      const realChance = upgradeChance(bet.stake, bet.value, rules, true);

      const target = bet.target ? await tx.prize.findFirst({ where: { AND: [WINNABLE, { id: bet.target, coinValue: bet.value }] } }) : null;
      if (bet.target && (!target || rules.off.includes(bet.target))) throw Errors.validation('Подарок закончился или его цена изменилась. Выберите другой');
      const stakeGift = await this.take(tx, user, bet.stake, bet.gift);

      const roll = upgradeRoll(saved.seed, bet.key);
      const game: UpgradeGame = {
        id: bet.key, stake: bet.stake, stakeGift, value: bet.value, target: target ? view(target) : undefined,
        chance: displayChance, roll, won: roll < realChance, hash: bet.hash, seed: saved.seed,
      };
      if (game.won && !(target && (await this.give(tx, user, target, game)))) {
        if (target) game.paidInStars = true;
        await tx.user.update({ where: { id: user.id }, data: { coins: { increment: bet.value } } });
      }
      saved.seed = newSeed();
      saved.last = game;
      saved.history = [{ id: game.id, stake: game.stake, value: game.value, chance: displayChance, won: game.won, stakeGift: stakeGift?.name, target: target?.name }, ...saved.history].slice(0, 20);
      await tx.auditEvent.create({
        data: {
          type: game.won ? 'UPGRADE_WIN' : 'UPGRADE_LOSE', userId: user.id,
          detailsJson: JSON.stringify({ id: game.id, stake: game.stake, stakeItem: bet.gift, value: game.value, target: target?.id, chance: displayChance, realChance, roll, hash: game.hash, paidInStars: game.paidInStars }),
        },
      });
    });
  }

  /** Списать ставку: звёзды с баланса или подарок по его цене. */
  private async take(tx: Tx, user: User, amount: number, itemId?: string): Promise<RoadGift | undefined> {
    if (!itemId) {
      const debit = await tx.user.updateMany({ where: { id: user.id, coins: { gte: amount } }, data: { coins: { decrement: amount } } });
      if (!debit.count) throw Errors.validation('Недостаточно звёзд');
      return undefined;
    }
    const used = await tx.inventoryItem.updateMany({
      where: { id: itemId, userId: user.id, status: 'OWNED', prize: { coinValue: amount } },
      data: { status: 'EXCHANGED_COINS' },
    });
    if (!used.count) throw Errors.validation('Подарок недоступен или его цена изменилась');
    return view((await tx.inventoryItem.findUniqueOrThrow({ where: { id: itemId }, include: { prize: true } })).prize);
  }

  /** Подарок в инвентарь; false — последний только что забрали, тогда игрок получит его цену звёздами. */
  private async give(tx: Tx, user: User, prize: { id: string; coinValue: number; stock: number | null }, game: UpgradeGame) {
    if (prize.stock !== null) {
      const where = { AND: [WINNABLE, { id: prize.id, coinValue: prize.coinValue }] };
      if (!(await tx.prize.updateMany({ where, data: { stock: { decrement: 1 } } })).count) return false;
    }
    await tx.inventoryItem.create({ data: { userId: user.id, prizeId: prize.id, source: 'UPGRADE', idemKey: `upgrade:${user.id}:${game.id}` } });
    return true;
  }

  private change(user: User, fn?: (tx: Tx, saved: Saved) => Promise<void>) {
    const key = `upgrade.v1.${user.id}`;
    return this.lock.run(key, async (): Promise<UpgradeState> => {
      const { saved, coins } = await this.db.$transaction(async (tx) => {
        const row = await tx.systemMeta.findUnique({ where: { key } });
        const saved: Saved = row ? JSON.parse(row.value) : { seed: newSeed(), last: null, history: [] };
        await fn?.(tx, saved);
        // Игра и баланс сохраняются вместе; устаревшая запись откатывает всё.
        const value = JSON.stringify(saved);
        if (!row) await tx.systemMeta.create({ data: { key, value } });
        else if (value !== row.value && !(await tx.systemMeta.updateMany({ where: { key, value: row.value }, data: { value } })).count) throw Errors.busy();
        const { coins } = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { coins: true } });
        return { saved, coins };
      });
      const { off, realFeePercent: _real, ...rules } = await this.settings.get('upgrade');
      const prizes = await this.db.prize.findMany({ where: WINNABLE, orderBy: [{ coinValue: 'asc' }, { sortOrder: 'asc' }] });
      return { ...rules, coins, gifts: prizes.filter((p) => !off.includes(p.id)).map(view), hash: hashSeed(saved.seed), last: saved.last, history: saved.history };
    });
  }
}

/** Подарки из раздела «Призы»: включены, есть цена и остаток. NFT выдаются по своим лимитам и сюда не входят. */
const WINNABLE = { enabled: true, type: { in: ['REAL', 'VIRTUAL'] }, coinValue: { gt: 0 }, OR: [{ stock: null }, { stock: { gt: 0 } }] };
const view = (p: { id: string; slug: string; name: string; imageUrl: string; coinValue: number }): RoadGift => ({ id: p.id, slug: p.slug, name: p.name, imageUrl: p.imageUrl, value: p.coinValue });
