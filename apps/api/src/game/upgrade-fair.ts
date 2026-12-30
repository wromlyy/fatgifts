import { createHash } from 'node:crypto';
import { UPGRADE_SCALE, upgradeChance, type UpgradeLimits } from '@fw/shared';
import { newSeed } from '../giveaways/fair';

/**
 * Число от 0 до 10 000 (с точностью 0,0001) целиком определяется ключом сервера и ключом игрока: первые 6 байт
 * sha256(`${seed}:${id}`) / 2^48 × 10000. Хеш seed показан до игры, а id присылает
 * приложение игрока, поэтому ни одна сторона не может подобрать результат.
 */
export const upgradeRoll = (seed: string, id: string) =>
  Math.floor((createHash('sha256').update(`${seed}:${id}`).digest().readUIntBE(0, 6) / 2 ** 48) * UPGRADE_SCALE * 10_000) / 10_000;

/** Проверка для админки: сколько из count ставок выиграет. Тот же шанс и тот же розыгрыш, что в игре; деньги не участвуют. */
export async function simulateUpgrade(stake: number, value: number, rules: UpgradeLimits, count: number) {
  const chance = upgradeChance(stake, value, rules);
  const seed = newSeed();
  let won = 0;
  for (let i = 0; i < count; i++) {
    if (upgradeRoll(seed, String(i)) < chance) won++;
    // Не держим сервер: игроки продолжают играть, пока идёт проверка.
    if (i % 5000 === 4999) await new Promise((r) => setImmediate(r));
  }
  return { stake, value, chance, won };
}
