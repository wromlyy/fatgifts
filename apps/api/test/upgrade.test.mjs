import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { UpgradeController } = require('../dist/api/upgrade.controller.js');
const { simulateUpgrade, upgradeRoll } = require('../dist/game/upgrade-fair.js');
const { DEFAULT_SETTINGS, upgradeChance, upgradeProblem, upgradeRange, upgradeRulesError, upgradeValue } = require('@fw/shared');

const R = DEFAULT_SETTINGS.upgrade;
const user = { id: 'u', coins: 1000 };
const sha = (v) => createHash('sha256').update(v).digest('hex');

function fixture(settings = {}) {
  const prize = (id, coinValue, stock = null) => ({ id, slug: id, name: id, imageUrl: `/prizes/${id}.webp`, coinValue, stock });
  let s = { rows: {}, coins: 1000, items: { own: { status: 'OWNED', prizeId: 'bear' } }, created: [], events: [], prizes: [prize('bear', 15), prize('ring', 100), prize('rare', 100, 1)] };
  const live = (p) => p.stock !== 0;
  const db = {
    systemMeta: {
      findUnique: async ({ where }) => (where.key in s.rows ? { value: s.rows[where.key] } : null),
      create: async ({ data }) => { s.rows[data.key] = data.value; },
      updateMany: async ({ where, data }) => (s.rows[where.key] === where.value ? ((s.rows[where.key] = data.value), { count: 1 }) : { count: 0 }),
    },
    user: {
      updateMany: async ({ where, data }) => (s.coins < where.coins.gte ? { count: 0 } : ((s.coins -= data.coins.decrement), { count: 1 })),
      update: async ({ data }) => { s.coins += data.coins.increment; },
      findUniqueOrThrow: async () => ({ coins: s.coins }),
    },
    prize: {
      findMany: async () => s.prizes.filter(live),
      findFirst: async ({ where: { AND: [, w] } }) => s.prizes.find((p) => p.id === w.id && p.coinValue === w.coinValue && live(p)) ?? null,
      updateMany: async ({ where: { AND: [, w] } }) => { const p = s.prizes.find((x) => x.id === w.id && live(x)); if (!p) return { count: 0 }; p.stock--; return { count: 1 }; },
    },
    inventoryItem: {
      updateMany: async ({ where, data }) => {
        const item = s.items[where.id];
        if (item?.status !== 'OWNED' || s.prizes.find((p) => p.id === item.prizeId).coinValue !== where.prize.coinValue) return { count: 0 };
        item.status = data.status;
        return { count: 1 };
      },
      findUniqueOrThrow: async ({ where }) => ({ prize: s.prizes.find((p) => p.id === s.items[where.id].prizeId) }),
      create: async ({ data }) => { s.created.push(data); },
    },
    auditEvent: { create: async ({ data }) => { s.events.push(data.type); } },
    // Как в базе: ошибка внутри транзакции откатывает всё.
    $transaction: async (fn) => { const before = structuredClone(s); try { return await fn(db); } catch (e) { s = before; throw e; } },
  };
  const rules = { ...R, ...settings };
  const api = new UpgradeController(db, { get: async () => rules });
  let n = 0;
  return {
    get s() { return s; }, api, rules,
    /** Подобрать ключ игрока под нужный исход: в тесте ключ сервера известен. */
    async play(won, extra = {}) {
      const { hash } = await api.state(user);
      const { seed } = JSON.parse(s.rows['upgrade.v1.u']);
      const bet = { stake: 20, value: 40, ...extra };
      const chance = upgradeChance(bet.stake, bet.value, rules);
      let key;
      do key = `test-key-${++n}`; while (upgradeRoll(seed, key) < (chance || 5000) !== won);
      const body = { chance: chance || 1, hash, key, ...bet };
      return { body, seed, state: await api.play(user, body) };
    },
  };
}

test('шанс: ×2 это 45%, дороже цель — ниже шанс, возврат игроку не больше 90%', () => {
  assert.equal(upgradeRulesError(R), null);
  assert.equal(upgradeChance(100, 200, R), 4500);
  let last = Infinity;
  for (const m of [120, 150, 200, 300, 500, 1000, 2500, 5000]) {
    const value = upgradeValue(100, m), chance = upgradeChance(100, value, R);
    assert.ok(chance > 0 && chance < last && (chance / 10_000) * (value / 100) <= 0.9 + 1e-9, `${m}: ${chance}`);
    last = chance;
  }
  // Цель чуть дороже ставки упирается в потолок, слишком дорогая недоступна.
  assert.equal(upgradeChance(100, 101, R), 7500);
  assert.equal(upgradeChance(10, 2000, R), 0);
  for (const [stake, value] of [[5, 50], [501, 900], [50, 50], [500, 5001], [10, 2000]]) assert.ok(upgradeProblem(stake, value, R), `${stake}→${value}`);
  for (let stake = R.minBet; stake <= R.maxBet; stake++) {
    const { min, max } = upgradeRange(stake, R);
    for (const m of [min, max]) assert.equal(upgradeProblem(stake, upgradeValue(stake, m), R), null, `${stake} ×${m / 100}`);
  }
  for (const bad of [{ minBet: 0 }, { maxBet: 5 }, { feePercent: 100 }, { maxChance: 101 }, { byOdds: true }, { odds: [{ mult: 500, oneIn: 0 }] }, { odds: [{ mult: 500, oneIn: 5 }, { mult: 500, oneIn: 6 }] }, { minChance: 80 }, { maxWin: NaN }, { off: [1] }]) assert.ok(upgradeRulesError({ ...R, ...bad }), JSON.stringify(bad));
});

test('частота выигрышей совпадает с показанным шансом', () => {
  const total = 40_000;
  for (const chance of [100, 1800, 4500, 7500]) {
    let won = 0;
    for (let i = 0; i < total; i++) if (upgradeRoll('seed', `${chance}-${i}`) < chance) won++;
    assert.ok(Math.abs(won / total - chance / 10_000) < 0.01, `${chance}: ${won / total}`);
  }
});

test('звёзды: выигрыш и проигрыш, повтор запроса ничего не меняет, ключ сходится с хешем', async () => {
  const f = fixture();
  const win = await f.play(true);
  assert.equal(win.state.coins, 1020);
  assert.equal(sha(win.state.last.seed), win.body.hash);
  assert.equal(win.state.last.won, true);
  assert.notEqual(win.state.hash, win.body.hash);
  assert.equal(JSON.stringify(win.state).includes(JSON.parse(f.s.rows['upgrade.v1.u']).seed), false);
  assert.equal((await f.api.play(user, win.body)).coins, 1020);
  const lose = await f.play(false);
  assert.equal(lose.state.coins, 1000);
  // Старая игра из истории тоже не разыгрывается заново.
  assert.equal((await f.api.play(user, win.body)).coins, 1000);
  assert.deepEqual(f.s.events, ['UPGRADE_WIN', 'UPGRADE_LOSE']);
});

test('подарок на подарок: ставка сгорает, цель падает в инвентарь один раз', async () => {
  const f = fixture();
  const { state } = await f.play(true, { stake: 15, gift: 'own', value: 100, target: 'rare' });
  assert.equal(state.coins, 1000);
  assert.equal(f.s.items.own.status, 'EXCHANGED_COINS');
  assert.deepEqual(f.s.created.map((x) => [x.prizeId, x.source]), [['rare', 'UPGRADE']]);
  assert.equal(state.gifts.some((g) => g.id === 'rare'), false);
  await assert.rejects(f.play(true, { stake: 15, gift: 'own', value: 100, target: 'ring' }));
  await assert.rejects(f.play(true, { stake: 20, value: 100, target: 'rare' }));
  assert.equal(f.s.coins, 1000);
});

test('нельзя: чужие цена, шанс и хеш, убранный подарок, выключенная игра, ставка вне границ', async () => {
  const f = fixture({ off: ['ring'] });
  assert.equal((await f.api.state(user)).gifts.some((g) => g.id === 'ring'), false);
  for (const extra of [{ value: 100, target: 'ring' }, { value: 90, target: 'bear' }, { chance: 9000 }, { hash: 'a'.repeat(64) }, { stake: 5 }, { stake: 501, value: 1000 }, { stake: 100, value: 100 }]) {
    await assert.rejects(f.play(true, extra), JSON.stringify(extra));
  }
  f.s.coins = 10;
  await assert.rejects(f.play(true));
  const off = fixture({ enabled: false });
  await assert.rejects(off.play(true));
  assert.equal(off.s.coins, 1000);
});

test('своя таблица: ×5 это 1 из 50, между строками плавно, RTP и границы не мешают', async () => {
  const rules = { ...R, maxWin: 1_000_000, byOdds: true, odds: [{ mult: 1000, oneIn: 100 }, { mult: 200, oneIn: 20 }, { mult: 500, oneIn: 50 }] };
  assert.equal(upgradeRulesError(rules), null);
  assert.equal(upgradeChance(100, 200, rules), 500);
  assert.equal(upgradeChance(100, 500, rules), 200);
  assert.equal(upgradeChance(20, 100, rules), 200);
  assert.ok(Math.abs(upgradeChance(100, 700, rules) - 10_000 / 70) < 0.001);
  assert.ok(Math.abs(upgradeChance(100, 100_000, rules) - 1) < 0.001);
  assert.equal(upgradeChance(100, 500, { ...rules, odds: [{ mult: 500, oneIn: 1 }] }), 10_000);
  assert.equal(upgradeChance(100, 500, { ...rules, odds: [{ mult: 500, oneIn: 100_000 }] }), 0.1);
  for (let stake = 1; stake <= 500; stake++) {
    const { min, max } = upgradeRange(stake, rules);
    for (const m of [min, max]) assert.equal(upgradeProblem(stake, upgradeValue(stake, m), { ...rules, minBet: 1 }), null, `${stake} ×${m / 100}`);
  }
  const f = fixture({ byOdds: true, odds: rules.odds });
  const { state } = await f.play(true, { stake: 20, value: 100 });
  assert.equal(state.last.chance, 200);
  assert.equal(state.coins, 1080);
});

test('проверка в админке сходится с настройкой', async () => {
  const rules = { ...R, byOdds: true, odds: [{ mult: 500, oneIn: 50 }] };
  const { won, chance } = await simulateUpgrade(100, 500, rules, 100_000);
  assert.equal(chance, 200);
  assert.ok(won > 1750 && won < 2250, String(won));
  assert.equal((await simulateUpgrade(100, 500, { ...rules, odds: [{ mult: 500, oneIn: 1 }] }, 1000)).won, 1000);
});
