import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPremiumChances } from '../dist/seed/premium-chances.js';
import { WheelService } from '../dist/game/wheel.service.js';

function fixture() {
  const prizes = [
    ...[100, 100, 100, 50, 50, 50, 50, 15].map((starCost, index) => ({
      id: 'gift' + index, slug: 'gift' + index, type: 'REAL', starCost,
    })),
    { id: 'nft', slug: 'nft', type: 'NFT', starCost: 0 },
    { id: 'caps', slug: 'caps', type: 'CAPS', starCost: 0 },
    { id: 'empty', slug: 'empty', type: 'EMPTY', starCost: 0 },
  ].map((p) => ({
    ...p, name: p.slug, enabled: true, stock: null,
    premiumWeightPpm: 7, weightPpm: 5, visualWeight: 10,
  }));
  const sectors = [];
  const settings = new Map([['settings.wheels', { value: '{"mode":"DUAL"}' }]]);
  const db = {
    prize: {
      findMany: async () => prizes,
      updateMany: async ({ data }) => prizes.forEach((p) => Object.assign(p, data)),
      update: async ({ where, data }) => Object.assign(prizes.find((p) => p.id === where.id), data),
    },
    wheelSector: {
      findMany: async () => sectors,
      create: async ({ data }) => sectors.push({ enabled: true, ...data }),
    },
    setting: {
      findUnique: async ({ where }) => settings.get(where.key),
      findUniqueOrThrow: async ({ where }) => settings.get(where.key),
      update: async ({ where, data }) => settings.set(where.key, data),
      create: async ({ data }) => settings.set(data.key, data),
    },
    $transaction: (fn) => fn(db),
  };
  const wheel = new WheelService(db, null);
  return { db, prizes, sectors, wheel };
}

test('premium preset applies category totals once and leaves regular weights intact', async () => {
  const { db, prizes, sectors } = fixture();
  await applyPremiumChances(db);
  const sum = (filter) => prizes.filter(filter).reduce((total, p) => total + p.premiumWeightPpm, 0);
  assert.equal(sum((p) => p.starCost === 100), 15000);
  assert.equal(sum((p) => p.starCost === 50), 25000);
  assert.equal(sum((p) => p.type === 'NFT'), 5000);
  assert.equal(sum((p) => p.type === 'CAPS'), 100000);
  assert.ok(prizes.every((p) => p.weightPpm === 5));
  assert.equal(sectors.length, 10);
  prizes[0].premiumWeightPpm = 12345;
  await applyPremiumChances(db);
  assert.equal(prizes[0].premiumWeightPpm, 12345);
});

test('premium drop table uses exact chances independent of player bonuses', async () => {
  const { db, prizes, wheel } = fixture();
  await applyPremiumChances(db);
  const low = await wheel.table(10000, { wheel: 'PREMIUM' });
  const boosted = await wheel.table(500000, { wheel: 'PREMIUM' });
  assert.deepEqual(low, boosted);
  assert.equal(low.find((p) => p.type === 'EMPTY').ppm, 855000);
  assert.equal(low.reduce((total, p) => total + p.ppm, 0), 1000000);
  for (const entry of low.filter((p) => p.type !== 'EMPTY')) {
    assert.equal(entry.ppm, prizes.find((p) => p.id === entry.prizeId).premiumWeightPpm);
  }
  prizes.find((p) => p.id === 'nft').stock = 0;
  const withoutNft = await wheel.table(10000, { wheel: 'PREMIUM' });
  assert.equal(withoutNft.find((p) => p.type === 'EMPTY').ppm, 860000);
});

test('admin endpoint preserves fractional percentages as integer ppm', async () => {
  const { AdminGameController } = await import('../dist/admin/admin-game.controller.js');
  const { db, prizes, wheel } = fixture();
  await applyPremiumChances(db);
  const controller = new AdminGameController(
    { ...db, $transaction: (updates) => Promise.all(updates) },
    { admin: async () => {} }, null, wheel, null, null, null, null,
  );
  await controller.premiumWeights({ weights: { gift0: 15000, caps: 25000, nft: 5000 } }, { telegramId: '1' });
  assert.equal(prizes.find((p) => p.id === 'gift0').premiumWeightPpm, 15000);
  assert.equal(prizes.find((p) => p.id === 'caps').premiumWeightPpm, 25000);
  assert.equal(prizes.find((p) => p.id === 'nft').premiumWeightPpm, 5000);
});
