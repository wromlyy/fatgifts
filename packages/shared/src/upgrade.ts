import type { RoadGift } from './road.js';

/** mult — множитель в сотых (500 = ×5), выигрывает одна ставка из oneIn. */
export interface UpgradeOdds {
  mult: number;
  oneIn: number;
}

/**
 * «Апгрейд»: игрок ставит звёзды или подарок и выбирает цель — подарок из каталога
 * либо ×N звёздами. Шанс считается одним из двух способов: общий RTP
 * (ставка / цена цели × RTP) или своя таблица «×5 — 1 из 50».
 * Игрок видит ровно тот шанс, по которому сервер решает исход.
 */
export interface UpgradeRules {
  enabled: boolean;
  minBet: number;
  maxBet: number;
  /** Самый дорогой выигрыш, звёзд. */
  maxWin: number;
  /** Доля сервиса, %; RTP = 100 − доля. При 10% цель ×2 выпадает в 45% случаев.
   *  Это шанс, который видят игроки. */
  feePercent: number;
  /** Реальный шанс на сервере (доля сервиса). Если не задан — совпадает с feePercent. */
  realFeePercent?: number;
  /** Границы шанса, %: дороже цель поставить нельзя, дешевле — шанс не растёт. */
  minChance: number;
  maxChance: number;
  /** Шансы из таблицы odds; тогда feePercent, minChance и maxChance не действуют. */
  byOdds: boolean;
  odds: UpgradeOdds[];
  /** Подарки каталога, убранные из игры (id призов). Новые подарки появляются сами. */
  off: string[];
}

export type UpgradeLimits = Omit<UpgradeRules, 'enabled' | 'off'>;

/** Шанс и выпавшее число — в сотых долях процента: 4500 = 45%. Хранятся с точностью до 0,0001. */
export const UPGRADE_SCALE = 10_000;

export interface UpgradeGame {
  /** Он же ключ игрока: входит в расчёт результата. */
  id: string;
  /** Цена ставки в звёздах. */
  stake: number;
  stakeGift?: RoadGift;
  /** Цена цели в звёздах. */
  value: number;
  target?: RoadGift;
  chance: number;
  /** От 0 до 10 000; меньше шанса — выигрыш. */
  roll: number;
  won: boolean;
  /** Подарок закончился — цена выдана звёздами. */
  paidInStars?: boolean;
  /** Хеш был показан до игры, ключ открыт после неё. */
  hash: string;
  seed: string;
}

export interface UpgradeState extends UpgradeLimits {
  enabled: boolean;
  coins: number;
  /** Подарки, которые сейчас можно выиграть. */
  gifts: RoadGift[];
  /** SHA-256 ключа следующей игры. */
  hash: string;
  last: UpgradeGame | null;
  history: { id: string; stake: number; value: number; chance: number; won: boolean; stakeGift?: string; target?: string }[];
}

/** Вероятность по таблице. Между строками шанс меняется плавно, за краями держится RTP крайней строки. */
function oddsProbability(mult: number, odds: UpgradeOdds[]): number {
  let lo: UpgradeOdds | undefined;
  let hi: UpgradeOdds | undefined;
  for (const o of odds) {
    if (o.mult <= mult && (!lo || o.mult > lo.mult)) lo = o;
    if (o.mult >= mult && (!hi || o.mult < hi.mult)) hi = o;
  }
  const edge = lo ?? hi;
  if (!edge) return 0;
  if (!lo || !hi) return edge.mult / edge.oneIn / mult;
  if (lo.mult === hi.mult) return 1 / lo.oneIn;
  const t = Math.log(mult / lo.mult) / Math.log(hi.mult / lo.mult);
  return 1 / (lo.oneIn * (hi.oneIn / lo.oneIn) ** t);
}

const fine = (v: number) => Math.floor(v * 10_000 + 1e-6) / 10_000;

/** Шанс в сотых долях процента; 0 — такую цель выбрать нельзя. */
export function upgradeChance(stake: number, value: number, r: UpgradeLimits, real = false): number {
  if (!(stake > 0) || value <= stake || value > r.maxWin) return 0;
  if (r.byOdds) return Math.min(UPGRADE_SCALE, fine(oddsProbability((value * 100) / stake, r.odds) * UPGRADE_SCALE));
  const fee = real && r.realFeePercent != null ? r.realFeePercent : r.feePercent;
  const chance = fine((stake * (100 - fee) * (UPGRADE_SCALE / 100)) / value);
  return chance < fine(r.minChance * 100) ? 0 : Math.min(chance, fine(r.maxChance * 100));
}

/** RTP цели, %: сколько в среднем возвращается игрокам с каждой ставки. */
export const upgradeRtp = (stake: number, value: number, r: UpgradeLimits) => (stake > 0 ? (upgradeChance(stake, value, r) * value) / stake / 100 : 0);

/** Почему цель недоступна, или null. Один текст для сервера и Mini App. */
export function upgradeProblem(stake: number, value: number, r: UpgradeLimits): string | null {
  const n = (v: number) => v.toLocaleString('ru-RU');
  if (!Number.isInteger(stake) || stake < r.minBet) return `Ставка от ${n(r.minBet)} ★`;
  if (stake > r.maxBet) return `Ставка до ${n(r.maxBet)} ★`;
  if (value <= stake) return 'Цель должна быть дороже ставки';
  if (value > r.maxWin) return `Выигрыш до ${n(r.maxWin)} ★`;
  return upgradeChance(stake, value, r) ? null : 'Цель слишком дорогая, увеличьте ставку';
}

export const upgradeValue = (stake: number, mult: number) => Math.floor((stake * mult) / 100 + 1e-9);

/** Границы множителя (сотые доли) для ставки: от самого частого выигрыша до самого крупного. */
export function upgradeRange(stake: number, r: UpgradeLimits): { min: number; max: number } {
  const back = 100 - r.feePercent;
  // Меньше чем на звезду выиграть нельзя, поэтому у мелких ставок свой минимум.
  const step = stake > 0 ? Math.ceil(((stake + 1) * 100) / stake - 1e-9) : 0;
  const min = Math.max(105, step, r.byOdds ? 0 : Math.ceil((back / r.maxChance) * 100 - 1e-9));
  const max = Math.floor(Math.min(r.byOdds ? Infinity : (back / r.minChance) * 100, stake > 0 ? (r.maxWin * 100) / stake : 10_000) + 1e-9);
  return { min, max: Math.max(min, max) };
}

/** Проверка настроек: текст ошибки или null. Одна и та же для сервера и формы в админке. */
export function upgradeRulesError(r: UpgradeRules): string | null {
  const whole = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;
  if (!whole(r.minBet) || !whole(r.maxBet) || r.maxBet < r.minBet || r.maxBet > 1_000_000) return 'Ставки: целые числа, минимум от 1, максимум не меньше минимума и не больше 1 000 000';
  if (!whole(r.maxWin) || r.maxWin <= r.minBet || r.maxWin > 10_000_000) return 'Самый большой выигрыш: целое число больше минимальной ставки и не больше 10 000 000';
  if (!(r.feePercent >= 0 && r.feePercent <= 99)) return 'RTP: от 1 до 100%';
  if (r.realFeePercent != null && !(r.realFeePercent >= 0 && r.realFeePercent <= 99)) return 'Реальный RTP: от 1 до 100%';
  if (!(r.minChance >= 0.0001 && r.maxChance <= 100 && r.minChance < r.maxChance)) return 'Шанс: от 0,0001 до 100%, минимальный меньше максимального';
  if (typeof r.byOdds !== 'boolean' || !Array.isArray(r.odds) || r.odds.length > 50) return 'В таблице шансов не больше 50 строк';
  if (r.byOdds && !r.odds.length) return 'Добавьте в таблицу хотя бы один множитель';
  for (const o of r.odds) {
    if (!Number.isInteger(o?.mult) || o.mult < 101 || o.mult > 100_000_000) return 'Множитель: от ×1,01 до ×1 000 000, не больше двух знаков после запятой';
    if (!(o.oneIn >= 1 && o.oneIn <= 1_000_000)) return `×${o.mult / 100}: выигрывает 1 из N, где N от 1 до 1 000 000`;
  }
  if (new Set(r.odds.map((o) => o.mult)).size !== r.odds.length) return 'Один множитель указан дважды';
  if (!Array.isArray(r.off) || r.off.length > 2000 || r.off.some((id) => typeof id !== 'string' || !id || id.length > 64)) return 'Неверный список убранных подарков';
  return null;
}
