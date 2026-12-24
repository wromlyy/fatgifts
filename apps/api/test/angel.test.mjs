import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEED_PRIZES, addAngelToWheels } from '../dist/seed/seed.js';

test('Мишка-ангел доступен для вывода и добавляется на оба колеса один раз', async () => {
  const angel = { ...SEED_PRIZES.find((p) => p.slug === 'angel'), id: 'angel', premiumWeightPpm: 0 };
  assert.equal(angel.telegramGiftId, '5868290979907241513');
  assert.equal(angel.withdrawable, true);
  assert.equal(angel.coinValue, 50);
  const rocket = { id: 'r', slug: 'rocket', type: 'REAL', enabled: true, weightPpm: 2201, premiumWeightPpm: 5000 };
  const sectors = ['REGULAR', 'PREMIUM'].map((wheel) => ({ wheel, position: 4, enabled: true, prizeId: rocket.id, prize: rocket }));
  let applied = false;
  const db = {
    $transaction: (fn) => fn(db),
    setting: { findUnique: () => applied, create: () => { applied = true; } },
    prize: {
      findUniqueOrThrow: () => angel,
      update: ({ where, data }) => {
        const prize = where.id === angel.id ? angel : rocket;
        for (const [k, value] of Object.entries(data)) prize[k] = typeof value === 'number' ? value : prize[k] - value.decrement;
      },
    },
    wheelSector: {
      findMany: ({ where }) => sectors.filter((s) => s.wheel === where.wheel),
      create: ({ data }) => sectors.push(data),
    },
  };
  await addAngelToWheels(db);
  await addAngelToWheels(db);
  assert.deepEqual(sectors.filter((s) => s.prizeId === angel.id).map((s) => s.wheel), ['REGULAR', 'PREMIUM']);
  assert.equal(angel.weightPpm, 1100);
  assert.equal(angel.premiumWeightPpm, 2500);
  assert.equal(angel.weightPpm + rocket.weightPpm, 2201);
  assert.equal(angel.premiumWeightPpm + rocket.premiumWeightPpm, 5000);
});
