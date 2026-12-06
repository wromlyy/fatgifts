// Честный выбор победителей розыгрыша: node --test apps/api/test/ (после `pnpm --filter @fw/api build`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { newSeed, hashSeed, verifySeed, drawOrder, prizeForPlace, validatePlaces } = require('../dist/giveaways/fair.js');

test('seed: хеш публикуется заранее и проверяется после итогов', () => {
  const seed = newSeed();
  assert.match(seed, /^[0-9a-f]{64}$/);
  assert.equal(hashSeed(seed), createHash('sha256').update(seed).digest('hex'));
  assert.ok(verifySeed(seed, hashSeed(seed)));
  assert.ok(!verifySeed(newSeed(), hashSeed(seed)));
});

test('порядок мест: детерминирован, воспроизводим вручную, меняется с другим seed', () => {
  const tickets = Array.from({ length: 50 }, (_, i) => i + 1);
  const seed = 'a'.repeat(64);
  const order = drawOrder(seed, tickets);
  assert.equal(order.length, 50);
  assert.equal(new Set(order).size, 50, 'каждый билет один раз');
  assert.deepEqual(drawOrder(seed, tickets), order, 'повторный расчёт даёт то же');
  // Независимая проверка: сортировка по sha256("seed:ticket") — то, что может повторить любой участник.
  const expected = [...tickets].sort((a, b) => {
    const ha = createHash('sha256').update(`${seed}:${a}`).digest('hex');
    const hb = createHash('sha256').update(`${seed}:${b}`).digest('hex');
    return ha < hb ? -1 : ha > hb ? 1 : a - b;
  });
  assert.deepEqual(order, expected);
  assert.notDeepEqual(drawOrder('b'.repeat(64), tickets), order);
  // Порядок вступления не влияет на результат.
  assert.deepEqual(drawOrder(seed, [...tickets].reverse()), order);
});

test('призы по местам: диапазоны и их валидация', () => {
  const rows = [
    { placeFrom: 1, placeTo: 1, prizeId: 'ring' },
    { placeFrom: 2, placeTo: 4, prizeId: 'cup' },
    { placeFrom: 5, placeTo: 14, prizeId: 'rose' },
  ];
  assert.equal(prizeForPlace(rows, 1).prizeId, 'ring');
  assert.equal(prizeForPlace(rows, 4).prizeId, 'cup');
  assert.equal(prizeForPlace(rows, 14).prizeId, 'rose');
  assert.equal(prizeForPlace(rows, 15), null);

  assert.deepEqual(validatePlaces(rows), { ok: true, total: 14 });
  assert.equal(validatePlaces([{ placeFrom: 1, placeTo: 2 }, { placeFrom: 2, placeTo: 3 }]).ok, false, 'пересечение');
  assert.equal(validatePlaces([{ placeFrom: 1, placeTo: 1 }, { placeFrom: 3, placeTo: 4 }]).ok, false, 'дыра в местах');
  assert.equal(validatePlaces([{ placeFrom: 2, placeTo: 3 }]).ok, false, 'не с первого места');
  assert.equal(validatePlaces([{ placeFrom: 1, placeTo: 0 }]).ok, false, 'перевёрнутый диапазон');
});
