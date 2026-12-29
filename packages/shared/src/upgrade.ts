import type { RoadGift } from './road.js';

/**
 * «Апгрейд»: игрок ставит звёзды или подарок и выбирает цель — подарок из каталога
 * либо ×N звёздами. Шанс = ставка / цена цели × (100% − доля сервиса).
 * Игрок видит ровно тот шанс, по которому сервер решает исход.
 */
export interface UpgradeRules {
  enabled: boolean;
  minBet: number;
  maxBet: number;
  /** Самый дорогой выигрыш, звёзд. */
  maxWin: number;
  /** Доля сервиса, %. При 10% цель ×2 выпадает в 45% случаев. */
  feePercent: number;
  /** Границы шанса, %: дороже цель поставить нельзя, дешевле — шанс не растёт. */
  minChance: number;
  maxChance: number;
  /** Подарки каталога, убранные из игры (id призов). Новые подарки появляются сами. */
  off: string[];
}

export type UpgradeLimits = Omit<UpgradeRules, 'enabled' | 'off'>;

/** Шанс и выпавшее число — в сотых долях процента: 4500 = 45%. */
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
  /** 0…9999; меньше шанса — выигрыш. */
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

/** Шанс в сотых долях процента; 0 — такую цель выбрать нельзя. */
export function upgradeChance(stake: number, value: number, r: UpgradeLimits): number {
  if (!(stake > 0) || value <= stake || value > r.maxWin) return 0;
  const chance = Math.floor((stake * (100 - r.feePercent) * (UPGRADE_SCALE / 100)) / value + 1e-9);
  return chance < Math.round(r.minChance * 100) ? 0 : Math.min(chance, Math.round(r.maxChance * 100));
}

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
  const min = Math.max(105, Math.ceil((back / r.maxChance) * 100 - 1e-9));
  const max = Math.floor(Math.min((back / r.minChance) * 100, stake > 0 ? (r.maxWin * 100) / stake : Infinity) + 1e-9);
  return { min, max: Math.max(min, max) };
}

/** Проверка настроек: текст ошибки или null. Одна и та же для сервера и формы в админке. */
export function upgradeRulesError(r: UpgradeRules): string | null {
  const whole = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;
  if (!whole(r.minBet) || !whole(r.maxBet) || r.maxBet < r.minBet || r.maxBet > 1_000_000) return 'Ставки: целые числа, минимум от 1, максимум не меньше минимума и не больше 1 000 000';
  if (!whole(r.maxWin) || r.maxWin <= r.minBet || r.maxWin > 10_000_000) return 'Самый большой выигрыш: целое число больше минимальной ставки и не больше 10 000 000';
  if (!(r.feePercent >= 0 && r.feePercent <= 90)) return 'Ваша доля: от 0 до 90%';
  if (!(r.minChance >= 0.01 && r.maxChance <= 95 && r.minChance < r.maxChance)) return 'Шанс: от 0,01 до 95%, минимальный меньше максимального';
  if (r.maxChance > 100 - r.feePercent) return `При доле ${r.feePercent}% шанс не может быть выше ${100 - r.feePercent}%`;
  if (!Array.isArray(r.off) || r.off.length > 2000 || r.off.some((id) => typeof id !== 'string' || !id || id.length > 64)) return 'Неверный список убранных подарков';
  return null;
}
