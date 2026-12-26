import { createHash } from 'node:crypto';
import { roadRisk } from '@fw/shared';

/**
 * Полоса с машиной целиком определяется seed'ом: первые 6 байт
 * sha256(`${seed}:${полоса}`) / 2^48 меньше риска полосы — там машина.
 */
export function roadCrash(seed: string, pass: number, lanes: number): number | null {
  for (let step = 1; step <= lanes; step++) {
    const roll = createHash('sha256').update(`${seed}:${step}`).digest().readUIntBE(0, 6) / 2 ** 48;
    if (roll < roadRisk(pass, step)) return step;
  }
  return null;
}

/** Что фиксирует хеш партии: и полоса с машиной, и seed. Проверяется без знания шансов. */
export const roadCommit = (seed: string, crash: number | null) => `${crash ?? 0}:${seed}`;
