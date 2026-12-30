import type { RoadGift } from './road.js';

/**
 * «Мины»: поле 5×5, игрок сам выбирает число мин. Каждая открытая кепка поднимает
 * множитель, забрать выигрыш можно, как только он больше ставки.
 * Шанс наткнуться на мину — ровно мины / закрытые клетки: его не меняет никто.
 * Админка задаёт RTP, от него зависят только множители.
 */
export const MINES_CELLS = 25;
export const MINES_MAX = MINES_CELLS - 1;

export interface MinesRules {
  enabled: boolean;
  minBet: number;
  maxBet: number;
  /** Потолок выигрыша, звёзд: на нём партия заканчивается сама. */
  maxWin: number;
  /** Сколько мин может выбрать игрок. */
  minMines: number;
  maxMines: number;
  /** Общий RTP, %. Это RTP, который видят игроки (множители). */
  rtp: number;
  /** Реальный RTP на сервере. Если не задан — совпадает с rtp. */
  realRtp?: number;
  /** Свой RTP для отдельных чисел мин; остальные берут общий. */
  rtps: { mines: number; rtp: number }[];
  /** Свой реальный RTP для отдельных чисел мин. */
  realRtps?: { mines: number; rtp: number }[];
}

export interface MinesGame {
  id: string;
  mines: number;
  amount: number;
  /** RTP и потолок не меняются до конца партии. */
  rtp: number;
  maxWin: number;
  /** Открытые клетки 0…24 по порядку. */
  opened: number[];
  status: 'ACTIVE' | 'WON' | 'LOST';
  payout: number;
  /** Чем поставили, если это был подарок из инвентаря. */
  stake?: RoadGift;
  /** SHA-256 от строки `мины через запятую:ключ`: известен с начала партии. */
  hash: string;
  /** Открываются только после конца партии. */
  field?: number[];
  seed?: string;
}

export interface MinesState extends Omit<MinesRules, 'rtp' | 'rtps'> {
  coins: number;
  /** RTP по числу мин: rtps[0] — для одной. */
  rtps: number[];
  game: MinesGame | null;
  history: { id: string; mines: number; opened: number; amount: number; payout: number; stake?: string }[];
}

export const minesRtp = (mines: number, r: Pick<MinesRules, 'rtp' | 'rtps' | 'realRtp' | 'realRtps'>, real = false) => {
  if (real) {
    const v = r.realRtps?.find((x) => x.mines === mines)?.rtp ?? r.realRtp;
    if (v != null) return v;
  }
  return r.rtps.find((x) => x.mines === mines)?.rtp ?? r.rtp;
};

/** Вероятность открыть столько клеток подряд и не задеть мину. */
export function minesSurvive(mines: number, opened: number): number {
  let p = 1;
  for (let i = 0; i < opened; i++) p *= (MINES_CELLS - mines - i) / (MINES_CELLS - i);
  return p;
}

/** Множитель в сотых долях: RTP / вероятность. */
export const minesMult = (mines: number, opened: number, rtp: number) => (opened ? Math.floor(rtp / minesSurvive(mines, opened) + 1e-6) : 0);

/** Сколько звёзд даст партия на этом шаге. */
export const minesPayout = (g: Pick<MinesGame, 'mines' | 'amount' | 'rtp' | 'maxWin'>, opened: number) =>
  Math.min(g.maxWin, Math.floor((g.amount * minesMult(g.mines, opened, g.rtp)) / 100));

/** Проверка настроек: текст ошибки или null. Одна и та же для сервера и формы в админке. */
export function minesRulesError(r: MinesRules): string | null {
  const whole = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;
  if (!whole(r.minBet) || !whole(r.maxBet) || r.maxBet < r.minBet || r.maxBet > 1_000_000) return 'Ставки: целые числа, минимум от 1, максимум не меньше минимума и не больше 1 000 000';
  if (!whole(r.maxWin) || r.maxWin <= r.maxBet || r.maxWin > 10_000_000) return 'Самый большой выигрыш: целое число больше максимальной ставки и не больше 10 000 000';
  if (!whole(r.minMines) || !whole(r.maxMines) || r.minMines > r.maxMines || r.maxMines > MINES_MAX) return `Мин на поле: от 1 до ${MINES_MAX}`;
  // Ниже 5% партия с одной миной не окупилась бы даже на полностью открытом поле.
  const ok = (v: unknown) => typeof v === 'number' && v >= 5 && v <= 1000;
  if (!ok(r.rtp)) return 'RTP: от 5 до 1000%';
  if (r.realRtp != null && !ok(r.realRtp)) return 'Реальный RTP: от 5 до 1000%';
  if (!Array.isArray(r.rtps) || r.rtps.length > MINES_MAX) return 'Неверная таблица RTP';
  for (const x of r.rtps) {
    if (!whole(x?.mines) || x.mines > MINES_MAX) return `Мин в таблице: от 1 до ${MINES_MAX}`;
    if (!ok(x.rtp)) return `Мин ${x.mines}: RTP от 5 до 1000%`;
  }
  return new Set(r.rtps.map((x) => x.mines)).size === r.rtps.length ? null : 'Одно число мин указано дважды';
}
