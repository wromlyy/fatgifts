import { createHash } from 'node:crypto';
import { UPGRADE_SCALE } from '@fw/shared';

/**
 * Число 0…9999 целиком определяется ключом сервера и ключом игрока: первые 6 байт
 * sha256(`${seed}:${id}`) / 2^48 × 10000. Хеш seed показан до игры, а id присылает
 * приложение игрока, поэтому ни одна сторона не может подобрать результат.
 */
export const upgradeRoll = (seed: string, id: string) =>
  Math.floor((createHash('sha256').update(`${seed}:${id}`).digest().readUIntBE(0, 6) / 2 ** 48) * UPGRADE_SCALE);
