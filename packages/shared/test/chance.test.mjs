import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDropTable, computeChance, pickFromTable, simulate, DEFAULT_SETTINGS, PPM_TOTAL, can } from '../dist/cjs/index.js';

const s = DEFAULT_SETTINGS.chance;
const prizes = [
  { id: 'bear', type: 'REAL', weightPpm: 3000, available: true },
  { id: 'heart', type: 'REAL', weightPpm: 3000, available: true },
  { id: 'rose', type: 'REAL', weightPpm: 2200, available: true },
  { id: 'cake', type: 'REAL', weightPpm: 1200, available: true },
  { id: 'ring', type: 'REAL', weightPpm: 600, available: true },
  { id: 'coins', type: 'COINS', weightPpm: 150000, available: true },
  { id: 'nft', type: 'NFT', weightPpm: 3, available: true },
  { id: 'empty', type: 'EMPTY', weightPpm: 839997, available: true },
];
const sum = (t) => t.reduce((a, e) => a + e.ppm, 0);
const ppmOf = (t, id) => t.find((e) => e.prizeId === id)?.ppm ?? 0;
const gifts = (t) => t.filter((e) => e.type === 'REAL').reduce((a, e) => a + e.ppm, 0);

test('шанс: база 0.3%, серия +0.02%/день, друзья +0.03%, потолок 0.4%', () => {
  assert.equal(computeChance({ settings: s, streakDays: 0, activeFriends: 0, boosted: false }).totalPpm, 3_000);
  assert.equal(computeChance({ settings: s, streakDays: 2, activeFriends: 0, boosted: false }).totalPpm, 3_400); // «Шанс 0.34%»
  assert.equal(computeChance({ settings: s, streakDays: 0, activeFriends: 3, boosted: false }).totalPpm, 3_900);
  const capped = computeChance({ settings: s, streakDays: 100, activeFriends: 100, boosted: true });
  assert.equal(capped.totalPpm, 4_000);
  assert.equal(capped.capped, true);
});

test('акция x1.2 действует на обычный шанс, но не выше потолка', () => {
  const c = computeChance({ settings: s, streakDays: 0, activeFriends: 0, boosted: false, campaigns: [{ chanceMultiplierPct: 120, extraChancePpm: 0 }] });
  assert.equal(c.totalPpm, 3_600);
});

test('прокрут из обмена: базовый 0.3% без бонусов', () => {
  const c = computeChance({ settings: s, streakDays: 30, activeFriends: 10, boosted: true, exchangeSpin: true });
  assert.equal(c.totalPpm, 3_000);
});

test('таблица: сумма ровно 1 000 000 при любом шансе', () => {
  for (const chance of [0, 1, 10_000, 16_000, 33_333, 100_000]) {
    const t = buildDropTable(prizes, chance);
    assert.equal(sum(t), PPM_TOTAL, `chance=${chance}`);
    assert.equal(gifts(t), chance, `gifts at ${chance}`);
  }
});

test('NFT: бонусы не меняют вес ни при каких условиях', () => {
  const low = buildDropTable(prizes, 10_000);
  const high = buildDropTable(prizes, 100_000);
  assert.equal(ppmOf(low, 'nft'), 3);
  assert.equal(ppmOf(high, 'nft'), 3);
  assert.equal(ppmOf(high, 'coins'), 150_000);
});

test('недоступный подарок: доля перераспределяется, шанс сохраняется', () => {
  const t = buildDropTable(prizes.map((p) => (p.id === 'ring' ? { ...p, available: false } : p)), 10_000);
  assert.equal(ppmOf(t, 'ring'), 0);
  assert.equal(gifts(t), 10_000);
  assert.equal(sum(t), PPM_TOTAL);
});

test('pickFromTable: границы диапазона', () => {
  const t = buildDropTable(prizes, 10_000);
  assert.equal(pickFromTable(t, 0).prizeId, t[0].prizeId);
  assert.equal(pickFromTable(t, PPM_TOTAL - 1).prizeId, t[t.length - 1].prizeId);
  assert.throws(() => pickFromTable(t, PPM_TOTAL));
  assert.throws(() => pickFromTable(t, -1));
});

test('симулятор: частота выигрыша близка к ожидаемой', () => {
  const t = buildDropTable(prizes, 10_000);
  const r = simulate(t, 200_000, { bear: 15, heart: 15, rose: 25, cake: 50, ring: 100 }, 8.5, 7);
  const expected = 10_000 + 150_000 + 3; // подарки + монеты + nft
  assert.ok(Math.abs(r.winRatePpm - expected) < 5_000, `winRate ${r.winRatePpm}`);
  assert.ok(r.rtpPct >= 0);
});

test('матрица прав', () => {
  assert.equal(can('OWNER', 'admins.manage'), true);
  assert.equal(can('ADMIN', 'admins.manage'), false);
  assert.equal(can('MODERATOR', 'packages.edit'), false);
  assert.equal(can('ANALYST', 'export'), true);
  assert.equal(can('ANALYST', 'users.ban'), false);
});
