import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { MINES_CELLS, MINES_MAX, minesPayout, minesRtp, type MinesGame, type MinesState, type RoadGift } from '@fw/shared';
import { CurrentUser, UserGuard } from '../auth/guards';
import { Errors } from '../common/errors';
import { KeyedMutex } from '../common/mutex';
import { RateLimit } from '../common/rate-limit';
import { assertCanPlay } from '../game/limits';
import { minesCommit, minesField } from '../game/mines-fair';
import { hashSeed, newSeed } from '../giveaways/fair';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

const id = z.string().min(1).max(64);
const Start = z.object({
  key: z.string().min(8).max(64),
  mines: z.number().int().min(1).max(MINES_MAX),
  amount: z.number().int().positive(),
  /** RTP и потолок, по которым игрок видел выигрыши: если админ их сменил, ставка не принимается. */
  rtp: z.number(),
  maxWin: z.number(),
  gift: id.optional(),
});
const Open = z.object({ id, cell: z.number().int().min(0).max(MINES_CELLS - 1) });
const Cash = z.object({ id });

type Game = MinesGame & Required<Pick<MinesGame, 'field' | 'seed'>> & { key: string; realRtp?: number };
type Saved = { game: Game | null; history: MinesState['history'] };
type Tx = Prisma.TransactionClient;

/** Партия игрока — одна строка SystemMeta, меняется вместе с балансом. */
@Controller('mines')
@UseGuards(UserGuard)
export class MinesController {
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
    await assertCanPlay(this.db, this.settings, user);
    const rules = await this.settings.get('mines');
    return this.change(user, async (tx, saved) => {
      if (saved.game?.key === bet.key) return;
      if (saved.game?.status === 'ACTIVE') throw Errors.validation('Сначала закончите текущую партию');
      if (!rules.enabled) throw Errors.validation('Игра временно выключена');
      if (bet.mines < rules.minMines || bet.mines > rules.maxMines) throw Errors.validation(`Мин на поле: от ${rules.minMines} до ${rules.maxMines}`);
      if (bet.amount < rules.minBet || bet.amount > rules.maxBet) throw Errors.validation(`Ставка от ${rules.minBet} до ${rules.maxBet} звёзд`);
      const displayRtp = minesRtp(bet.mines, rules);
      if (bet.rtp !== displayRtp || bet.maxWin !== rules.maxWin) throw Errors.validation('Множители обновились. Проверьте ставку');
      const realRtp = minesRtp(bet.mines, rules, true);
      const stake = await this.take(tx, user, bet.amount, bet.gift);
      const seed = newSeed();
      const field = minesField(bet.mines);
      saved.game = {
        id: randomUUID(), key: bet.key, mines: bet.mines, amount: bet.amount, rtp: displayRtp, realRtp, maxWin: rules.maxWin,
        opened: [], status: 'ACTIVE', payout: 0, stake, field, seed, hash: hashSeed(minesCommit(field, seed)),
      };
      await this.audit(tx, user, 'MINES_BET', saved.game);
    });
  }

  @Post('open')
  @RateLimit({ limit: 200, windowSec: 60 })
  open(@CurrentUser() user: User, @Body() body: unknown) {
    const { id, cell } = Open.parse(body);
    return this.change(user, async (tx, saved) => {
      const game = this.current(saved, id);
      // Повтор уже сделанного хода (обрыв связи) просто возвращает состояние.
      if (game.status !== 'ACTIVE' || game.opened.includes(cell)) return;
      game.opened.push(cell);
      if (game.field.includes(cell)) {
        game.status = 'LOST';
        await this.finish(tx, user, saved, game);
      } else if (game.opened.length === MINES_CELLS - game.mines || minesPayout({ ...game, rtp: game.realRtp ?? game.rtp }, game.opened.length) >= game.maxWin) {
        await this.pay(tx, user, saved, game);
      }
    });
  }

  @Post('cash')
  @RateLimit({ limit: 60, windowSec: 60 })
  cash(@CurrentUser() user: User, @Body() body: unknown) {
    const { id } = Cash.parse(body);
    return this.change(user, async (tx, saved) => {
      const game = this.current(saved, id);
      if (game.status !== 'ACTIVE') return;
      if (minesPayout({ ...game, rtp: game.realRtp ?? game.rtp }, game.opened.length) <= game.amount) throw Errors.validation('Откройте ещё клетку: выигрыш пока не больше ставки');
      await this.pay(tx, user, saved, game);
    });
  }

  private current(saved: Saved, id: string) {
    if (saved.game?.id !== id) throw Errors.notFound('Партия');
    return saved.game;
  }

  private async pay(tx: Tx, user: User, saved: Saved, game: Game) {
    game.status = 'WON';
    game.payout = minesPayout({ ...game, rtp: game.realRtp ?? game.rtp }, game.opened.length);
    await tx.user.update({ where: { id: user.id }, data: { coins: { increment: game.payout } } });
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
    const { prize: p } = await tx.inventoryItem.findUniqueOrThrow({ where: { id: itemId }, include: { prize: true } });
    return { id: p.id, slug: p.slug, name: p.name, imageUrl: p.imageUrl, value: p.coinValue };
  }

  private async finish(tx: Tx, user: User, saved: Saved, game: Game) {
    const { id, mines, amount, payout, opened, stake } = game;
    saved.history = [{ id, mines, opened: opened.length - (game.status === 'LOST' ? 1 : 0), amount, payout, stake: stake?.name }, ...saved.history].slice(0, 20);
    await this.audit(tx, user, game.status === 'WON' ? 'MINES_WIN' : 'MINES_LOSE', game);
  }

  private audit(tx: Tx, user: User, type: string, { id, mines, amount, rtp, opened, payout, hash, stake }: Game) {
    return tx.auditEvent.create({ data: { type, userId: user.id, detailsJson: JSON.stringify({ id, mines, amount, rtp, opened: opened.length, payout, hash, stakeGift: stake?.id }) } });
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

  private async view({ game, history }: Saved, coins: number): Promise<MinesState> {
    const rules = await this.settings.get('mines');
    const { realRtp: _r, realRtps: _rs, ...publicRules } = rules;
    return { ...publicRules, rtps: Array.from({ length: MINES_MAX }, (_, i) => minesRtp(i + 1, rules)), coins, history, game: game && publicGame(game) };
  }
}

const rowKey = (user: User) => `mines.v1.${user.id}`;

/** Пока партия идёт, мины и ключ не покидают сервер. */
function publicGame({ key: _key, seed, field, realRtp: _real, ...game }: Game & { realRtp?: number }): MinesGame {
  return game.status === 'ACTIVE' ? game : { ...game, seed, field };
}
