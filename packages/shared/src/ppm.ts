/**
 * Вероятности хранятся целыми числами в ppm (parts per million):
 * 1 000 000 ppm = 100%, 10 000 ppm = 1%, 1 ppm = 0.0001%.
 * Все операции целочисленные — без float-погрешностей.
 */

export const PPM_TOTAL = 1_000_000;

/** 1% = 10 000 ppm */
export const PPM_PER_PERCENT = 10_000;

export function percentToPpm(percent: number): number {
  if (!Number.isFinite(percent)) throw new Error('percent must be finite');
  return Math.round(percent * PPM_PER_PERCENT);
}

/** Форматирует ppm как проценты для UI. Целочисленная арифметика, без float. */
export function formatPpm(ppm: number, maxFractionDigits = 4): string {
  if (!Number.isInteger(ppm) || ppm < 0) throw new Error('ppm must be a non-negative integer');
  const whole = Math.floor(ppm / PPM_PER_PERCENT);
  const frac = ppm % PPM_PER_PERCENT;
  if (frac === 0) return `${whole}%`;
  const fracStr = frac.toString().padStart(4, '0').slice(0, maxFractionDigits).replace(/0+$/, '');
  return fracStr ? `${whole}.${fracStr}%` : `${whole}%`;
}

/** ppm → проценты (число) для полей ввода админки. */
export function ppmToPercent(ppm: number): number {
  return Math.round(ppm) / PPM_PER_PERCENT;
}

/** Понятная подпись шанса: '0,5% (≈1 из 200)'. 0 → '0% (не выпадает)'. */
export function formatChance(ppm: number): string {
  const p = Math.max(0, Math.round(ppm));
  const pct = formatPpm(p).replace('.', ',');
  if (p === 0) return `${pct} (не выпадает)`;
  if (p >= PPM_TOTAL) return `${pct} (всегда)`;
  const n = Math.round(PPM_TOTAL / p);
  return `${pct} (≈1 из ${n.toLocaleString('ru-RU').replace(/\u00a0/g, ' ')})`;
}

export function clampPpm(ppm: number, min = 0, max = PPM_TOTAL): number {
  return Math.min(max, Math.max(min, Math.trunc(ppm)));
}

/** Сумма весов секторов должна быть ровно 100%. */
export function sumIsComplete(weights: readonly number[]): boolean {
  return weights.reduce((acc, w) => acc + w, 0) === PPM_TOTAL;
}
