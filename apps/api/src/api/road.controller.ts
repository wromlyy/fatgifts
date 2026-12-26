import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ROAD_LEVELS, roadMult, roadPayout, type RoadGame, type RoadLevel, type RoadState } from '@fw/shared';
import { CurrentUser, UserGuard } from '../auth/guards';
import { Errors } from '../common/errors';
import { KeyedMutex } from '../common/mutex';
import { RateLimit } from '../common/rate-limit';
import { roadCrash } from '../game/road-fair';
import { hashSeed, newSeed } from '../giveaways/fair';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

const key = z.string().min(8).max(64);
const Start = z.object({
  key,
  level: z.enum(Object.keys(ROAD_LEVELS) as [RoadLevel, ...RoadLevel[]]),
  amount: z.number().int().positive(),
  fee: z.number().min(0).max(100),
});
const Step = z.object({ key, id: z.string().min(1).max(64), step: z.number().int().positive() });
const Cash = z.object({ key, id: z.string().min(1).max(64) });

type Game = Required<RoadGame> & { key: string };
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
      if (bet.fee !== road.feePercent) throw Errors.validation('Множители обновились. Проверьте ставку');
      if (bet.amount < road.minBet || bet.amount > road.maxBet) throw Errors.validation(`Ставка от ${road.minBet} до ${road.maxBet} звёзд`);
      const debit = await tx.user.updateMany({ where: { id: user.id, coins: { gte: bet.amount } }, data: { coins: { decrement: bet.amount } } });
      if (!debit.count) throw Errors.validation('Недостаточно звёзд');
      const seed = newSeed();
      saved.game = {
        id: randomUUID(), key: bet.key, level: bet.level, amount: bet.amount, fee: bet.fee,
        steps: 0, status: 'ACTIVE', payout: 0, seed, hash: hashSeed(seed), crash: roadCrash(seed, bet.level),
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
    game.payout = roadPayout(game.amount, roadMult(game.level, game.steps, game.fee));
    await tx.user.update({ where: { id: user.id }, data: { coins: { increment: game.payout } } });
    await this.finish(tx, user, saved, game);
  }

  private async finish(tx: Tx, user: User, saved: Saved, game: Game) {
    const { id, level, amount, payout, steps, fee } = game;
    const mult = game.status === 'WON' ? roadMult(level, steps, fee) : 0;
    saved.history = [{ id, level, amount, mult, payout }, ...saved.history].slice(0, 20);
    await this.audit(tx, user, game.status === 'WON' ? 'ROAD_WIN' : 'ROAD_LOSE', game);
  }

  private audit(tx: Tx, user: User, type: string, { id, level, amount, fee, steps, payout, hash }: Game) {
    return tx.auditEvent.create({ data: { type, userId: user.id, detailsJson: JSON.stringify({ id, level, amount, fee, steps, payout, hash }) } });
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
    const { enabled, feePercent: fee, minBet, maxBet } = await this.settings.get('road');
    return { enabled, fee, minBet, maxBet, coins, history, game: game && publicGame(game) };
  }
}

const rowKey = (user: User) => `road.v1.${user.id}`;

/** Пока партия идёт, seed и полоса с машиной не покидают сервер. */
function publicGame({ key: _key, seed, crash, ...game }: Game): RoadGame {
  return game.status === 'ACTIVE' ? game : { ...game, seed, crash };
}
