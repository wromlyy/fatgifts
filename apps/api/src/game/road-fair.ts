import { createHash } from 'node:crypto';
import { ROAD_LEVELS, roadRisk, type RoadLevel } from '@fw/shared';

/**
 * Полоса с машиной целиком определяется seed'ом (commit–reveal, как в розыгрышах),
 * поэтому после партии её может пересчитать любой: первые 6 байт
 * sha256(`${seed}:${полоса}`) / 2^48 меньше риска полосы — там машина.
 */
export function roadCrash(seed: string, level: RoadLevel): number | null {
  for (let step = 1; step <= ROAD_LEVELS[level].lanes; step++) {
    const roll = createHash('sha256').update(`${seed}:${step}`).digest().readUIntBE(0, 6) / 2 ** 48;
    if (roll < roadRisk(level, step)) return step;
  }
  return null;
}
