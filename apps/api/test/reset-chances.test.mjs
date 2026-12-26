import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { SEED_PRIZES } = require('../dist/seed/seed.js');
const { defaultPrizeChances } = require('../dist/seed/default-chances.js');

const PREMIUM = ['gem', 'cup', 'ring', 'champagne', 'bouquet', 'cake', 'angel', 'caps', 'empty'];
const messy = () => SEED_PRIZES.map((p) => ({ ...p, id: p.slug, enabled: true, weightPpm: 12_345, premiumWeightPpm: 54_321, sectors: PREMIUM.includes(p.slug) ? [{ wheel: 'PREMIUM', enabled: true }] : [] }));
const extra = (o) => ({ id: o.slug, enabled: true, sectors: [{ wheel: 'PREMIUM', enabled: true }], ...o });

test('сброс: исходные шансы, сумма 100%, NFT и свои призы на месте', () => {
  const mine = extra({ slug: 'mine', type: 'REAL', weightPpm: 700, premiumWeightPpm: 900 });
  const nft = extra({ slug: 'nft_x', type: 'NFT', weightPpm: 5, premiumWeightPpm: 6 });
  const next = defaultPrizeChances([...messy(), mine, nft]);
  const by = Object.fromEntries(next.map((p) => [p.id, p]));
  assert.equal(next.reduce((a, p) => a + p.weightPpm, 0), 1_000_000);
  assert.deepEqual([by.caps.weightPpm, by.bear.weightPpm, by.rocket.weightPpm, by.angel.weightPpm, by.gem.weightPpm], [50_000, 3_600, 1_100, 1_100, 0]);
  assert.equal(by.gem.premiumWeightPpm + by.cup.premiumWeightPpm + by.ring.premiumWeightPpm, 15_000);
  assert.equal(by.champagne.premiumWeightPpm + by.bouquet.premiumWeightPpm + by.cake.premiumWeightPpm + by.angel.premiumWeightPpm, 25_000);
  assert.deepEqual([by.caps.premiumWeightPpm, by.bear.premiumWeightPpm], [100_000, 0]);
  assert.deepEqual([by.mine.weightPpm, by.mine.premiumWeightPpm, by.nft_x.weightPpm, by.nft_x.premiumWeightPpm], [700, 900, 5, 6]);
});

test('сброс не проходит, если со своими призами выходит больше 100%', () => {
  assert.equal(defaultPrizeChances([...messy(), extra({ slug: 'mine', type: 'CAPS', weightPpm: 960_000, premiumWeightPpm: 0 })]), null);
  assert.equal(defaultPrizeChances([...messy(), extra({ slug: 'mine', type: 'CAPS', weightPpm: 0, premiumWeightPpm: 900_000 })]), null);
});
