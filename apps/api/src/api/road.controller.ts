import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type GameSettings, ROAD_CELLS, ROAD_LEVELS, ROAD_LEVEL_IDS, roadMults, roadPayout, roadPrizes, type RoadGame, type RoadGift, type RoadLevel, type RoadState } from '@fw/shared';
import { CurrentUser, UserGuard } from '../auth/guards';
import { Errors } from '../common/errors';
import { KeyedMutex } from '../common/mutex';
import { RateLimit } from '../common/rate-limit';
import { roadCommit, roadCrash } from '../game/road-fair';
import { hashSeed, newSeed } from '../giveaways/fair';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

const key = z.string().min(8).max(64);
const Start = z.object({
  key,
  level: z.enum(Object.keys(ROAD_LEVELS) as [RoadLevel, ...RoadLevel[]]),
  amount: z.number().int().positive(),
  /** Множители, которые видел игрок: если админ их сменил, ставка не принимается. */
  mults: z.array(z.number()).max(ROAD_CELLS),
  gift: z.string().min(1).max(64).optional(),
});
const Step = z.object({ key, id: z.string().min(1).max(64), step: z.number().int().positive() });
const Cash = z.object({ key, id: z.string().min(1).max(64) });

type Game = RoadGame & Required<Pick<RoadGame, 'seed' | 'crash'>> & { key: string };
type Saved = { game: Game | null; history: RoadState['history'] };
type Tx = Prisma.TransactionClient;

/** Партия игрока хранится одной строкой SystemMeta и меняется вместе с балансом. */
@Controller('road')
@UseGuards(UserGuard)
export class RoadController {
  private lock = new KeyedMutex();
  constructor(private db: PrismaService, private settings: SettingsService) {}

  @Get()
  @RateLimit({ limit: 60, windowSec: 60 })
  async state(@CurrentUser() user: User) {
    const row = await this.db.systemMeta.findUnique({ where: { key: rowKey(user) } });
    return this.view(row ? JSON.parse(row.value) : { game: null, history: [] }, user.coins);
  }

  @Post('start')
  @RateLimit({ limit: 60, windowSec: 60 })
  async start(@CurrentUser() user: User, @Body() body: unknown) {
    const bet = Start.parse(body);
    const road = await this.settings.get('road');
    return this.change(user, async (tx, saved) => {
      if (saved.game?.key === bet.key) return;
      if (saved.game?.status === 'ACTIVE') throw Errors.validation('Сначала закончите текущую партию');
      if (!road.enabled) throw Errors.validation('Игра временно выключена');
      const mults = multsOf(road)[bet.level];
      if (bet.mults.join() !== mults.join()) throw Errors.validation('Множители обновились. Проверьте ставку');
      if (bet.amount < road.minBet || bet.amount > road.maxBet) throw Errors.validation(`Ставка от ${road.minBet} до ${road.maxBet} звёзд`);
      const stake = await this.take(tx, user, bet.amount, bet.gift);
      const seed = newSeed();
      const crash = roadCrash(seed, road[ROAD_LEVELS[bet.level].pass], mults.length);
      saved.game = {
        id: randomUUID(), key: bet.key, level: bet.level, amount: bet.amount, mults,
        steps: 0, status: 'ACTIVE', payout: 0, stake, prizes: roadPrizes(bet.amount, mults, road.giftPrizes ? await this.gifts(tx) : []), seed, hash: hashSeed(roadCommit(seed, crash)), crash,
      };
      await this.audit(tx, user, 'ROAD_BET', saved.game);
    });
  }

  @Post('step')
  @RateLimit({ limit: 150, windowSec: 60 })
  step(@CurrentUser() user: User, @Body() body: unknown) {
    const { id, step } = Step.parse(body);
    return this.change(user, async (tx, saved) => {
      const game = this.current(saved, id);
      // Повтор уже сделанного хода (обрыв связи) просто возвращает состояние.
      if (step <= game.steps || game.status !== 'ACTIVE') return;
      if (step !== game.steps + 1) throw Errors.validation('Ход устарел');
      if (game.crash === step) {
        game.status = 'LOST';
        await this.finish(tx, user, saved, game);
        return;
      }
      game.steps = step;
      if (step === ROAD_LEVELS[game.level].lanes) await this.pay(tx, user, saved, game);
    });
  }

  @Post('cash')
  @RateLimit({ limit: 60, windowSec: 60 })
  cash(@CurrentUser() user: User, @Body() body: unknown) {
    const { id } = Cash.parse(body);
    return this.change(user, async (tx, saved) => {
      const game = this.current(saved, id);
      if (game.status !== 'ACTIVE') return;
      if (!game.steps) throw Errors.validation('Сначала пройдите хотя бы одну полосу');
      await this.pay(tx, user, saved, game);
    });
  }

  private current(saved: Saved, id: string) {
    if (saved.game?.id !== id) throw Errors.notFound('Партия');
    return saved.game;
  }

  private async pay(tx: Tx, user: User, saved: Saved, game: Game) {
    game.status = 'WON';
    game.payout = roadPayout(game.amount, game.mults[game.steps - 1]);
    const gift = await this.give(tx, user, game);
    game.won = { gift, coins: game.payout - (gift?.value ?? 0) };
    await tx.user.update({ where: { id: user.id }, data: { coins: { increment: game.won.coins } } });
    await this.finish(tx, user, saved, game);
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
    const item = await tx.inventoryItem.findUniqueOrThrow({ where: { id: itemId }, include: { prize: true } });
    return roadGift(item.prize);
  }

  private async gifts(db: Pick<Tx, 'prize'>): Promise<RoadGift[]> {
    const prizes = await db.prize.findMany({ where: WINNABLE, orderBy: [{ coinValue: 'asc' }, { sortOrder: 'asc' }] });
    return prizes.map(roadGift);
  }

  /** Подарок полосы в инвентарь. Сняли с выдачи, сменили цену или кончился — null, тогда всё уйдёт звёздами. */
  private async give(tx: Tx, user: User, game: Game): Promise<RoadGift | null> {
    const gift = game.prizes[game.steps - 1];
    if (!gift) return null;
    const where = { AND: [WINNABLE, { id: gift.id, coinValue: gift.value }] };
    const prize = await tx.prize.findFirst({ where });
    if (!prize) return null;
    if (prize.stock !== null) {
      const reserved = await tx.prize.updateMany({ where, data: { stock: { decrement: 1 } } });
      if (!reserved.count) return null;
    }
    await tx.inventoryItem.create({ data: { userId: user.id, prizeId: gift.id, source: 'ROAD', idemKey: `road:${game.id}` } });
    return gift;
  }

  private async finish(tx: Tx, user: User, saved: Saved, game: Game) {
    const { id, level, amount, payout, steps } = game;
    const mult = game.status === 'WON' ? game.mults[steps - 1] : 0;
    saved.history = [{ id, level, amount, mult, payout, gift: game.won?.gift?.name }, ...saved.history].slice(0, 20);
    await this.audit(tx, user, game.status === 'WON' ? 'ROAD_WIN' : 'ROAD_LOSE', game);
  }

  private audit(tx: Tx, user: User, type: string, { id, level, amount, mults, steps, payout, hash, stake, won }: Game) {
    return tx.auditEvent.create({ data: { type, userId: user.id, detailsJson: JSON.stringify({ id, level, amount, mult: mults[steps - 1] ?? 0, steps, payout, hash, stakeGift: stake?.id, wonGift: won?.gift?.id }) } });
  }

  private change(user: User, fn: (tx: Tx, saved: Saved) => Promise<void>) {
    const key = rowKey(user);
    return this.lock.run(key, async () => {
      const { saved, coins } = await this.db.$transaction(async (tx) => {
        const row = await tx.systemMeta.findUnique({ where: { key } });
        const saved: Saved = row ? JSON.parse(row.value) : { game: null, history: [] };
        await fn(tx, saved);
        // Партия и баланс сохраняются вместе; устаревшая запись откатывает всё.
        const value = JSON.stringify(saved);
        if (!row) await tx.systemMeta.create({ data: { key, value } });
        else if (value !== row.value && !(await tx.systemMeta.updateMany({ where: { key, value: row.value }, data: { value } })).count) throw Errors.busy();
        const { coins } = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { coins: true } });
        return { saved, coins };
      });
      return this.view(saved, coins);
    });
  }

  private async view({ game, history }: Saved, coins: number): Promise<RoadState> {
    const road = await this.settings.get('road');
    const { enabled, feePercent: fee, minBet, maxBet, giftPrizes } = road;
    return { enabled, fee, mults: multsOf(road), minBet, maxBet, coins, history, gifts: giftPrizes ? await this.gifts(this.db) : [], game: game && publicGame(game) };
  }
}

/** Те же подарки, что игрок может взять за звёзды в инвентаре. */
const WINNABLE = { enabled: true, type: { in: ['REAL', 'VIRTUAL'] }, coinValue: { gt: 0 }, OR: [{ stock: null }, { stock: { gt: 0 } }] };
const roadGift = (p: { id: string; name: string; imageUrl: string; coinValue: number }): RoadGift => ({ id: p.id, name: p.name, imageUrl: p.imageUrl, value: p.coinValue });
const multsOf = (road: GameSettings['road']) =>
  Object.fromEntries(ROAD_LEVEL_IDS.map((id) => [id, roadMults(id, road[ROAD_LEVELS[id].pass], road.feePercent)])) as RoadState['mults'];
const rowKey = (user: User) => `road.v1.${user.id}`;

/** Пока партия идёт, seed и полоса с машиной не покидают сервер. */
function publicGame({ key: _key, seed, crash, ...game }: Game): RoadGame {
  return game.status === 'ACTIVE' ? game : { ...game, seed, crash };
}
