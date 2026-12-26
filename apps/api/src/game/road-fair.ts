import { createHash } from 'node:crypto';

/**
 * Полоса с машиной целиком определяется seed'ом: первые 6 байт
 * sha256(`${seed}:${полоса}`) / 2^48 меньше шанса наезда на полосе — там машина.
 */
export function roadCrash(seed: string, hits: number[]): number | null {
  const lane = hits.findIndex((hit, i) => createHash('sha256').update(`${seed}:${i + 1}`).digest().readUIntBE(0, 6) / 2 ** 48 < hit / 100);
  return lane < 0 ? null : lane + 1;
}

/** Что фиксирует хеш партии: и полоса с машиной, и seed. Проверяется без знания шансов. */
export const roadCommit = (seed: string, crash: number | null) => `${crash ?? 0}:${seed}`;
