import { Body, Controller, Get, Logger, OnModuleDestroy, OnModuleInit, Post, UseGuards } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { arenaWinner, arenaPayout, ArenaState, THROW_MS, RESULT_MS } from '@fw/shared';
import { CurrentUser, UserGuard } from '../auth/guards';
import { Errors } from '../common/errors';
import { KeyedMutex } from '../common/mutex';
import { RateLimit } from '../common/rate-limit';
import { assertNotBlocked } from '../game/limits';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

const Bet = z.object({
  id: z.number().int().positive(), key: z.string().min(8).max(64),
  amount: z.number().int().min(10).max(1_000_000),
  gift: z.string().min(1).max(64).optional(), fee: z.number().min(0).max(100),
});
type Player = { uid: string; name: string; photo: string | null; stake: number };
type Round = Omit<ArenaState, 'players' | 'now'> & {
  players: Player[];
  bets: { uid: string; key: string; amount: number; gift?: string }[];
  paid: boolean;
};
const key = 'arena.v1';
function empty(id: number, history: Round['history']): Round {
  return { id, history, fee: 5, closes: 0, players: [], bets: [], winner: null, paid: false };
}
const total = (r: Round) => r.players.reduce((sum, p) => sum + p.stake, 0);

@Controller('arena')
@UseGuards(UserGuard)
export class ArenaController implements OnModuleInit, OnModuleDestroy {
  // Readers share the last committed snapshot. Bets always reread from storage.
  private snapshot?: { until: number; value: string | null };
  /** Последний сохранённый банк: пока чужая ставка пишется в базу, зрители видят его, а не ждут очередь. */
  private committed?: Round;
  private lock = new KeyedMutex();
  private timer?: NodeJS.Timeout;
  private logger = new Logger('Arena');
  constructor(private db: PrismaService, private settings: SettingsService) {}

  onModuleInit() {
    // Resolve outstanding stakes after a restart, even without open clients.
    this.timer = setInterval(() => {
      if (!this.lock.isLocked(key)) void this.sync().catch(e => this.logger.error(e));
    }, 1000);
  }
  onModuleDestroy() { clearInterval(this.timer); }

  @Get()
  @RateLimit({ limit: 100, windowSec: 60 })
  state(@CurrentUser() user: User) {
    return this.committed && this.lock.isLocked(key) ? this.view(this.committed, user) : this.sync(user);
  }

  @Post('bet')
  @RateLimit({ limit: 15, windowSec: 60 })
  async bet(@CurrentUser() user: User, @Body() body: unknown) {
    const bet = Bet.parse(body);
    await assertNotBlocked(this.settings, user);
    return this.sync(user, bet);
  }

  private sync(user?: User, bet?: z.infer<typeof Bet>) {
    return this.lock.run(key, async () => {
      if (bet || !this.snapshot || this.snapshot.until <= Date.now()) {
        const saved = await this.db.systemMeta.findUnique({ where: { key } });
        this.snapshot = { until: Date.now() + 3000, value: saved?.value ?? null };
      }
      const row = this.snapshot.value === null ? null : { value: this.snapshot.value };
      let r: Round = row ? JSON.parse(row.value) : empty(1, []);
      if (!r.players.length) r.fee = (await this.settings.get('arena')).feePercent;
      const now = Date.now();
      const elapsed = now - r.closes;
      const due = r.closes && elapsed >= (r.paid ? THROW_MS + RESULT_MS : r.winner === null ? 0 : THROW_MS);
      if (bet || due) {
        this.snapshot = undefined;
        await this.db.$transaction(async tx => {
          if (bet && user) {
            if (bet.id !== r.id || bet.fee !== r.fee) throw Errors.validation('Банк обновился. Проверьте ставку');
            if (r.bets.some(b => b.uid === user.id && b.key === bet.key)) return;
            if (r.closes && Date.now() >= r.closes) throw Errors.validation('Приём ставок завершён');
            await this.place(tx, r, user, bet);
          } else if (r.players.length === 1) {
            const uid = r.players[0].uid;
            const gifts = r.bets.flatMap(b => b.gift ? [b.gift] : []);
            if (gifts.length) {
              const restored = await tx.inventoryItem.updateMany({ where: { userId: uid, id: { in: gifts }, status: 'EXCHANGED_COINS' }, data: { status: 'OWNED' } });
              if (restored.count !== gifts.length) throw Errors.busy();
            }
            const coins = r.bets.reduce((n, b) => n + (b.gift ? 0 : b.amount), 0);
            await tx.user.update({ where: { id: uid }, data: { coins: { increment: coins } } });
            await tx.auditEvent.create({ data: { type: 'ARENA_REFUND', userId: uid, detailsJson: JSON.stringify({ id: r.id, coins, gifts }) } });
            r = empty(r.id + 1, r.history);
          } else {
            if (r.winner === null) r.winner = arenaWinner(r.players, randomInt(total(r)));
            if (!r.paid && elapsed >= THROW_MS) {
              const { uid, name } = r.players[r.winner];
              const payout = arenaPayout(total(r), r.fee);
              await tx.user.update({ where: { id: uid }, data: { coins: { increment: payout } } });
              await tx.auditEvent.create({ data: { type: 'ARENA_WIN', userId: uid, detailsJson: JSON.stringify({ id: r.id, payout, commission: total(r) - payout, fee: r.fee }) } });
              r.history = [{ id: r.id, name, payout }, ...r.history].slice(0, 10);
              r.paid = true;
            }
            if (elapsed >= THROW_MS + RESULT_MS) r = empty(r.id + 1, r.history);
          }
          // Commit the snapshot and balance changes together. A stale writer rolls back.
          const value = JSON.stringify(r);
          if (!row) await tx.systemMeta.create({ data: { key, value } });
          else if (!(await tx.systemMeta.updateMany({ where: { key, value: row.value }, data: { value } })).count) throw Errors.busy();
        });
        this.snapshot = { until: Date.now() + 3000, value: JSON.stringify(r) };
      }
      if (!r.players.length) r.fee = (await this.settings.get('arena')).feePercent;
      this.committed = r;
      return this.view(r, user);
    });
  }

  private view({ id, closes, winner, history, fee, players }: Round, user?: User): ArenaState {
    return { id, closes, winner, history, fee, players: players.map(({ uid, ...p }) => ({ ...p, mine: uid === user?.id })), now: Date.now() };
  }

  private async place(tx: Prisma.TransactionClient, r: Round, user: User, bet: z.infer<typeof Bet>) {
    const { amount, gift } = bet;
    const uid = user.id;
    let player = r.players.find(p => p.uid === uid);
    if ((!player && r.players.length >= 64) || r.bets.length >= 512) throw Errors.validation('Банк заполнен');
    if (gift) {
      const used = await tx.inventoryItem.updateMany({
        where: { id: gift, userId: uid, status: 'OWNED', prize: { coinValue: amount } },
        data: { status: 'EXCHANGED_COINS' },
      });
      if (!used.count) throw Errors.validation('Подарок недоступен или его цена изменилась');
    } else {
      const debit = await tx.user.updateMany({ where: { id: uid, coins: { gte: amount } }, data: { coins: { decrement: amount } } });
      if (!debit.count) throw Errors.validation('Недостаточно звёзд');
    }
    if (!player) {
      player = { uid, name: (user.firstName || 'Игрок').slice(0, 24), photo: user.photoUrl, stake: 0 };
      r.players.push(player);
      if (r.players.length <= 2) r.closes = Date.now() + (r.players.length === 1 ? 60000 : 20000);
    }
    player.stake += amount;
    r.bets.push({ uid, amount, gift, key: bet.key });
    await tx.auditEvent.create({ data: { type: 'ARENA_BET', userId: uid, detailsJson: JSON.stringify(bet) } });
  }
}
