/**
 * Расчёт шанса и таблицы выпадения. Чистые функции: одинаково работают на
 * сервере (реальные прокруты) и в админке (симулятор RTP). Только целые числа.
 *
 * Модель:
 *  - chancePpm — вероятность выиграть ОБЫЧНЫЙ подарок (type REAL/VIRTUAL).
 *    Базовые weightPpm подарков задают их пропорции; суммарно они
 *    масштабируются до chancePpm (база + серия + друзья + усиление + акции, ≤ потолка).
 *  - NFT: вес фиксирован (weightPpm, 1–5 ppm) и НЕ зависит ни от каких бонусов.
 *  - COINS: вес фиксирован.
 *  - EMPTY: забирает остаток до 1 000 000 (если «Пусто» несколько — пропорционально весам).
 */
import { PPM_TOTAL } from './ppm.js';
import type { GameSettings } from './settings.js';

export interface ChanceInput {
  settings: GameSettings['chance'];
  streakDays: number;
  activeFriends: number;
  boosted: boolean;
  /** Активные акции: множитель (100 = x1) и надбавка в ppm. */
  campaigns?: { chanceMultiplierPct: number; extraChancePpm: number }[];
  /** Прокрут, полученный обменом подарка: фиксированный базовый шанс без бонусов. */
  exchangeSpin?: boolean;
  /** Прокрут, купленный за Telegram Stars: шанс ×paidMultiplier (потолок paidCapPpm). */
  paidSpin?: boolean;
}

export interface ChanceBreakdown {
  basePpm: number;
  streakPpm: number;
  friendsPpm: number;
  boostPpm: number;
  campaignPpm: number;
  capPpm: number;
  totalPpm: number;
  capped: boolean;
  /** Надбавка за прокрут, купленный за Stars (0 для обычных). */
  paidPpm?: number;
}

export function computeChance(input: ChanceInput): ChanceBreakdown {
  const s = input.settings;
  if (input.exchangeSpin) {
    const total = Math.min(s.exchangeSpinChancePpm, s.capPpm);
    return {
      basePpm: total,
      streakPpm: 0,
      friendsPpm: 0,
      boostPpm: 0,
      campaignPpm: 0,
      capPpm: s.capPpm,
      totalPpm: total,
      capped: false,
    };
  }
  const basePpm = s.basePpm;
  const streakPpm = Math.max(0, Math.trunc(input.streakDays)) * s.streakBonusPpmPerDay;
  const friendsPpm = Math.max(0, Math.trunc(input.activeFriends)) * s.friendBonusPpm;
  const boostPpm = input.boosted ? s.boostedExtraPpm : 0;
  const before = basePpm + streakPpm + friendsPpm + boostPpm;

  let campaignPpm = 0;
  for (const c of input.campaigns ?? []) {
    const mult = Math.max(0, Math.trunc(c.chanceMultiplierPct));
    campaignPpm += Math.floor((before * (mult - 100)) / 100) + Math.max(0, Math.trunc(c.extraChancePpm));
  }
  const raw = Math.max(0, before + campaignPpm);
  const normal = Math.min(raw, s.capPpm);
  if (input.paidSpin && (s.paidMultiplier ?? 1) > 1) {
    // Купленный за Stars прокрут: обычный шанс ×N, свой (более высокий) потолок. На NFT не действует.
    const cap = Math.max(s.capPpm, s.paidCapPpm ?? s.capPpm);
    const paidRaw = Math.floor(normal * Math.max(1, s.paidMultiplier));
    const totalPpm = Math.min(paidRaw, cap);
    return { basePpm, streakPpm, friendsPpm, boostPpm, campaignPpm, capPpm: cap, totalPpm, capped: paidRaw > cap, paidPpm: totalPpm - normal };
  }
  return { basePpm, streakPpm, friendsPpm, boostPpm, campaignPpm, capPpm: s.capPpm, totalPpm: normal, capped: raw > s.capPpm, paidPpm: 0 };
}

export interface TablePrize {
  id: string;
  type: string; // REAL | VIRTUAL | COINS | CAPS | EMPTY | NFT
  weightPpm: number;
  available: boolean; // enabled && stock > 0 (для NFT — проверяется отдельно гейтами)
}

export interface TableEntry {
  prizeId: string;
  type: string;
  ppm: number;
}

const REGULAR = new Set(['REAL', 'VIRTUAL']);

/**
 * Строит таблицу выпадения с суммой ровно PPM_TOTAL.
 * Недоступные (выключенные / нет на складе) обычные призы исключаются, и их доля
 * перераспределяется на остальные подарки, так что итоговый шанс на подарок сохраняется.
 */
export function buildDropTable(prizes: TablePrize[], chancePpm: number): TableEntry[] {
  const regular = prizes.filter((p) => REGULAR.has(p.type) && p.available && p.weightPpm > 0);
  const nft = prizes.filter((p) => p.type === 'NFT' && p.available && p.weightPpm > 0);
  // Звёзды и кепки (CAPS) — фиксированный вес, бонусы шанса на них не действуют.
  const coins = prizes.filter((p) => (p.type === 'COINS' || p.type === 'CAPS') && p.available && p.weightPpm > 0);
  const empty = prizes.filter((p) => p.type === 'EMPTY' && p.available);
  if (empty.length === 0) throw new Error('At least one EMPTY prize is required');

  const entries: TableEntry[] = [];
  let used = 0;

  for (const p of nft) {
    entries.push({ prizeId: p.id, type: p.type, ppm: p.weightPpm });
    used += p.weightPpm;
  }
  for (const p of coins) {
    entries.push({ prizeId: p.id, type: p.type, ppm: p.weightPpm });
    used += p.weightPpm;
  }

  const giftSum = regular.reduce((a, p) => a + p.weightPpm, 0);
  const chance = Math.max(0, Math.min(chancePpm, PPM_TOTAL - used));
  if (giftSum > 0 && chance > 0) {
    let assigned = 0;
    regular.forEach((p, i) => {
      // Последний подарок забирает остаток округления, сумма = chance ровно.
      const ppm = i === regular.length - 1 ? chance - assigned : Math.floor((p.weightPpm * chance) / giftSum);
      assigned += ppm;
      entries.push({ prizeId: p.id, type: p.type, ppm });
    });
    used += chance;
  }

  const rest = PPM_TOTAL - used;
  if (rest < 0) throw new Error('Drop table overflow: fixed weights exceed 100%');
  const emptySum = empty.reduce((a, p) => a + Math.max(1, p.weightPpm), 0);
  let assignedEmpty = 0;
  empty.forEach((p, i) => {
    const ppm =
      i === empty.length - 1 ? rest - assignedEmpty : Math.floor((Math.max(1, p.weightPpm) * rest) / emptySum);
    assignedEmpty += ppm;
    entries.push({ prizeId: p.id, type: p.type, ppm });
  });

  return entries.filter((e) => e.ppm > 0);
}

/** Выбор по таблице: roll — целое 0..PPM_TOTAL-1 из crypto-secure RNG. */
export function pickFromTable(table: TableEntry[], roll: number): TableEntry {
  if (!Number.isInteger(roll) || roll < 0 || roll >= PPM_TOTAL) throw new Error('roll out of range');
  let acc = 0;
  for (const e of table) {
    acc += e.ppm;
    if (roll < acc) return e;
  }
  return table[table.length - 1];
}

/** Детерминированный ГПСЧ для симулятора админки (не для реальных прокрутов). */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % PPM_TOTAL;
  };
}

export interface SimulationResult {
  spins: number;
  counts: Record<string, number>;
  winRatePpm: number;
  starsCostTotal: number;
  rtpPct: number; // стоимость призов / выручка
}

export function simulate(
  table: TableEntry[],
  spins: number,
  starCostByPrize: Record<string, number>,
  starsPerSpin: number,
  seed = 42,
): SimulationResult {
  const rng = seededRng(seed);
  const counts: Record<string, number> = {};
  let wins = 0;
  let cost = 0;
  for (let i = 0; i < spins; i++) {
    const e = pickFromTable(table, rng());
    counts[e.prizeId] = (counts[e.prizeId] ?? 0) + 1;
    if (e.type !== 'EMPTY') wins++;
    cost += starCostByPrize[e.prizeId] ?? 0;
  }
  const revenue = spins * starsPerSpin;
  return {
    spins,
    counts,
    winRatePpm: spins ? Math.round((wins * PPM_TOTAL) / spins) : 0,
    starsCostTotal: cost,
    rtpPct: revenue ? Math.round((cost / revenue) * 10_000) / 100 : 0,
  };
}
