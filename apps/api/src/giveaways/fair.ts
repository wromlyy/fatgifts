import { createHash, randomBytes } from 'node:crypto';

/**
 * Честный выбор победителей (commit–reveal):
 *   1. При публикации генерируется секретный seed, а sha256(seed) показывается игрокам заранее.
 *   2. У каждого участника — номер билета (1, 2, 3 … в порядке вступления).
 *   3. На итогах порядок билетов = сортировка по sha256(`${seed}:${ticket}`).
 *   4. После итогов seed раскрывается: любой может пересчитать хеши и проверить места.
 * Админ не может подобрать seed под конкретного игрока: хеш опубликован до старта.
 */
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

export const newSeed = () => randomBytes(32).toString('hex');
export const hashSeed = (seed: string) => sha(seed);
export const verifySeed = (seed: string, seedHash: string) => sha(seed) === seedHash;

/** Билеты в порядке мест: первый — 1 место. Детерминированно для одного seed. */
export function drawOrder(seed: string, tickets: number[]): number[] {
  return tickets
    .map((t) => ({ t, h: sha(`${seed}:${t}`) }))
    .sort((a, b) => (a.h < b.h ? -1 : a.h > b.h ? 1 : a.t - b.t))
    .map((x) => x.t);
}

export interface PlaceRange {
  placeFrom: number;
  placeTo: number;
}

/** Строка призов, к которой относится место (диапазоны «1», «2–4», «5–14»). */
export function prizeForPlace<T extends PlaceRange>(rows: T[], place: number): T | null {
  return rows.find((r) => place >= r.placeFrom && place <= r.placeTo) ?? null;
}

/** Сколько мест покрывают призы и нет ли пересечений/дыр (валидация редактора). */
export function validatePlaces(rows: PlaceRange[]): { ok: boolean; total: number; error?: string } {
  const sorted = [...rows].sort((a, b) => a.placeFrom - b.placeFrom);
  let expect = 1;
  for (const r of sorted) {
    if (r.placeFrom < 1 || r.placeTo < r.placeFrom) return { ok: false, total: 0, error: `Неверный диапазон мест ${r.placeFrom}–${r.placeTo}` };
    if (r.placeFrom !== expect) return { ok: false, total: 0, error: r.placeFrom < expect ? `Места ${r.placeFrom}–${r.placeTo} пересекаются с другими` : `Нет приза для места ${expect}` };
    expect = r.placeTo + 1;
  }
  return { ok: true, total: expect - 1 };
}
