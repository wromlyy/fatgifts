/**
 * Таймлайн прокрута — чистая функция angle(t). Все числа зафиксированы здесь,
 * анимация детерминирована (её можно поставить на паузу или прокрутить ?t=).
 *
 *  1. Замах:      0 → WINDUP_MS, колесо уходит назад на WINDUP_DEG (ease-in-out).
 *  2. Ожидание:   держим замах, пока сервер не вернёт сектор (обычно < 300 мс).
 *  3. Прокрут:    SPIN_MS по кривой SPIN_EASE: короткий разгон, долгое замедление.
 *  4. Залипание:  колесо проходит цель на SETTLE_DEG и мягко возвращается за SETTLE_MS
 *                 (критически демпфированно — без видимого отскока).
 */
import { cubicBezier } from './bezier';

export const WINDUP_MS = 380;
export const WINDUP_DEG = -14;
export const SPIN_MS = 5200;
export const TURNS = 6;
export const SETTLE_DEG = 2.2;
export const SETTLE_MS = 420;
export const REDUCED_SPIN_MS = 900;

export const SPIN_EASE = cubicBezier(0.3, 0.05, 0.08, 1);
const WINDUP_EASE = cubicBezier(0.45, 0, 0.55, 1);
const SETTLE_EASE = cubicBezier(0.33, 0, 0.2, 1);

export function windupAngle(base: number, t: number): number {
  return base + WINDUP_DEG * WINDUP_EASE(Math.min(1, t / WINDUP_MS));
}

/** Угол основного прокрута от `from` до `to` за время t (мс от начала фазы 3). */
export function spinAngle(from: number, to: number, t: number, reduced: boolean): { angle: number; done: boolean } {
  if (reduced) {
    const p = Math.min(1, t / REDUCED_SPIN_MS);
    return { angle: from + (to - from) * SPIN_EASE(p), done: p >= 1 };
  }
  const over = to + SETTLE_DEG;
  if (t < SPIN_MS) return { angle: from + (over - from) * SPIN_EASE(t / SPIN_MS), done: false };
  const p = Math.min(1, (t - SPIN_MS) / SETTLE_MS);
  return { angle: over - SETTLE_DEG * SETTLE_EASE(p), done: p >= 1 };
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Детерминированное смещение внутри сектора из id (без Math.random). */
export function jitterFromId(id: string, halfWidth: number): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  const unit = ((h >>> 0) % 1000) / 1000 - 0.5; // -0.5..0.5
  return unit * halfWidth * 0.7;
}

/** Итоговый угол поворота, при котором указатель (сверху) указывает на центр сектора + jitter. */
export function targetRotation(current: number, sectorCenter: number, jitter: number, turns: number): number {
  const desired = mod(-(sectorCenter + jitter), 360);
  const diff = mod(desired - mod(current, 360), 360);
  return current + turns * 360 + diff;
}

/** Индекс сектора под указателем при повороте rotation. */
export function sectorAt(rotation: number, starts: number[], ends: number[]): number {
  const local = mod(-rotation, 360);
  for (let i = 0; i < starts.length; i++) if (local >= starts[i] && local < ends[i]) return i;
  return starts.length - 1;
}
