import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeChance, DEFAULT_SETTINGS } from '../dist/esm/index.js';

test('премиум-крутка: шанс ×10 от обычного, свой потолок', () => {
  const settings = DEFAULT_SETTINGS.chance;
  const base = computeChance({ settings, streakDays: 0, activeFriends: 0, boosted: false });
  const paid = computeChance({ settings, streakDays: 0, activeFriends: 0, boosted: false, paidSpin: true });
  assert.equal(settings.paidMultiplier, 10);
  assert.equal(paid.totalPpm, base.totalPpm * 10);
  assert.equal(paid.paidPpm, paid.totalPpm - base.totalPpm);
  const strong = computeChance({ settings, streakDays: 60, activeFriends: 30, boosted: true, paidSpin: true });
  assert.equal(strong.totalPpm, settings.paidCapPpm, 'не выше потолка для купленных');
  const off = computeChance({ settings: { ...settings, paidMultiplier: 1 }, streakDays: 0, activeFriends: 0, boosted: false, paidSpin: true });
  assert.equal(off.totalPpm, base.totalPpm, 'множитель 1 — без надбавки');
});
