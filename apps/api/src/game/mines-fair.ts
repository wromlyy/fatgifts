import { randomInt } from 'node:crypto';
import { MINES_CELLS, minesPayout, type MinesRules, minesRtp } from '@fw/shared';

/** Случайные клетки мин, по возрастанию. Поле решено до первого хода и потом не меняется. */
export function minesField(mines: number): number[] {
  const cells = Array.from({ length: MINES_CELLS }, (_, i) => i);
  for (let i = 0; i < mines; i++) {
    const j = randomInt(i, MINES_CELLS);
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells.slice(0, mines).sort((a, b) => a - b);
}

export const minesCommit = (field: number[], seed: string) => `${field.join(',')}:${seed}`;

/**
 * Проверка для админки: count партий на настоящих полях. Игрок открывает клетки по порядку
 * (места мин случайны, поэтому порядок неважен). won — сколько партий дошло до шага.
 */
export async function simulateMines(mines: number, amount: number, rules: MinesRules, count: number) {
  const reached = new Array<number>(MINES_CELLS + 1).fill(0);
  for (let i = 0; i < count; i++) {
    reached[minesField(mines)[0]]++;
    // Не держим сервер: игроки продолжают играть, пока идёт проверка.
    if (i % 5000 === 4999) await new Promise((r) => setImmediate(r));
  }
  const game = { mines, amount, rtp: minesRtp(mines, rules), maxWin: rules.maxWin };
  const rows: { opened: number; payout: number; won: number }[] = [];
  let won = count;
  for (let opened = 1; opened <= MINES_CELLS - mines; opened++) {
    won -= reached[opened - 1];
    const payout = minesPayout(game, opened);
    if (payout > amount) rows.push({ opened, payout, won });
    if (payout >= rules.maxWin) break;
  }
  return rows;
}
