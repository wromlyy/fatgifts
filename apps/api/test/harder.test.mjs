import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { makeHarder, oldRoadTable } = require('../dist/seed/seed.js');
const { DEFAULT_SETTINGS, ROAD_LEVEL_IDS } = require('@fw/shared');

const OLD_CHANCE = { basePpm: 10_000, streakBonusPpmPerDay: 3_000, friendBonusPpm: 5_000, capPpm: 100_000, boostedSpinsPerDay: 15, boostedExtraPpm: 5_000, activeFriendDays: 3, exchangeSpinChancePpm: 10_000, paidMultiplier: 10, paidCapPpm: 300_000 };

function fake({ road = {}, chance = {}, caps = 150_000 } = {}) {
  const levels = Object.fromEntries(ROAD_LEVEL_IDS.map((id) => [id, oldRoadTable(id)]));
  const rows = new Map([
    ['settings.road', JSON.stringify({ enabled: true, minBet: 10, maxBet: 300, giftPrizes: true, levels: { ...levels, ...road } })],
    ['settings.chance', JSON.stringify({ ...OLD_CHANCE, ...chance })],
  ]);
  const prizes = { caps: { id: 'caps', weightPpm: caps }, empty: { id: 'empty', weightPpm: 840_000 } };
  const db = {
    $transaction: (fn) => fn(db),
    setting: {
      findUnique: async ({ where }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null),
      update: async ({ where, data }) => rows.set(where.key, data.value),
      create: async ({ data }) => rows.set(data.key, data.value),
    },
    prize: {
      findUnique: async ({ where }) => prizes[where.slug],
      update: async ({ where, data }) => { const p = prizes[where.id]; p.weightPpm = typeof data.weightPpm === 'number' ? data.weightPpm : p.weightPpm + data.weightPpm.increment; },
    },
  };
  return { db, prizes, get: (k) => JSON.parse(rows.get(`settings.${k}`)), set: (k, v) => rows.set(`settings.${k}`, JSON.stringify(v)) };
}

test('старые значения по умолчанию заменяются один раз', async () => {
  assert.deepEqual(ROAD_LEVEL_IDS.map((id) => oldRoadTable(id).mults[0]), [103, 113, 125, 158]);
  const f = fake();
  await makeHarder(f.db);
  assert.deepEqual(f.get('road').levels, DEFAULT_SETTINGS.road.levels);
  assert.equal(f.get('road').maxBet, 300);
  assert.deepEqual(f.get('chance'), DEFAULT_SETTINGS.chance);
  assert.equal(f.prizes.caps.weightPpm + f.prizes.empty.weightPpm, 990_000);
  // Админ вернул старое: повторный запуск не трогает.
  f.set('chance', OLD_CHANCE);
  await makeHarder(f.db);
  assert.deepEqual(f.get('chance'), OLD_CHANCE);
  assert.equal(f.prizes.caps.weightPpm, 80_000);
});

test('то, что админ настроил сам, не меняется', async () => {
  const mine = { ...oldRoadTable('HARD'), hits: Array(10).fill(50) };
  const f = fake({ road: { HARD: mine }, chance: { basePpm: 7_000 }, caps: 99_000 });
  await makeHarder(f.db);
  assert.deepEqual(f.get('road').levels.HARD, mine);
  assert.deepEqual(f.get('road').levels.EASY, DEFAULT_SETTINGS.road.levels.EASY);
  assert.deepEqual(f.get('chance'), { ...OLD_CHANCE, basePpm: 7_000 });
  assert.equal(f.prizes.caps.weightPpm, 99_000);
});
