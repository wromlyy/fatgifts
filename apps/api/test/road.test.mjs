import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RoadController } = require('../dist/api/road.controller.js');
const { roadCrash } = require('../dist/game/road-fair.js');
const { ROAD_LEVELS, ROAD_LEVEL_IDS, roadMult, roadPayout, roadPrizes, roadRisk } = require('@fw/shared');

const user = { id: 'u', coins: 1000 };
const gift = (id, coinValue, stock = null) => ({ id, name: id, imageUrl: `/prizes/${id}.webp`, coinValue, stock });
const GIFTS = [gift('heart', 15), gift('bear', 15), gift('rose', 25), gift('ring', 100)];

function fixture(settings = {}) {
  const state = { rows: new Map(), coins: 1000, events: [], items: { own: { userId: 'u', status: 'OWNED', prizeId: 'bear' } }, created: [], prizes: GIFTS.map((p) => ({ ...p })) };
  const road = { enabled: true, feePercent: 5, minBet: 10, maxBet: 500, giftPrizes: false, ...settings };
  const db = {
    systemMeta: {
      findUnique: async ({ where }) => state.rows.has(where.key) ? { value: state.rows.get(where.key) } : null,
      create: async ({ data }) => { state.rows.set(data.key, data.value); },
      updateMany: async ({ where, data }) => {
        if (state.rows.get(where.key) !== where.value) return { count: 0 };
        state.rows.set(where.key, data.value);
        return { count: 1 };
      },
    },
    user: {
      updateMany: async ({ where, data }) => {
        if (state.coins < where.coins.gte) return { count: 0 };
        state.coins -= data.coins.decrement;
        return { count: 1 };
      },
      update: async ({ data }) => { state.coins += data.coins.increment; },
      findUniqueOrThrow: async () => ({ coins: state.coins }),
    },
    prize: {
      findMany: async () => state.prizes.filter((p) => p.stock !== 0),
      findFirst: async ({ where: { AND: [, w] } }) => state.prizes.find((p) => p.id === w.id && p.coinValue === w.coinValue && p.stock !== 0) ?? null,
      updateMany: async ({ where: { AND: [, w] } }) => { state.prizes.find((p) => p.id === w.id).stock--; return { count: 1 }; },
    },
    inventoryItem: {
      updateMany: async ({ where, data }) => {
        const item = state.items[where.id];
        const prize = GIFTS.find((p) => p.id === item?.prizeId);
        if (!item || item.userId !== where.userId || item.status !== where.status || prize.coinValue !== where.prize.coinValue) return { count: 0 };
        item.status = data.status;
        return { count: 1 };
      },
      findUniqueOrThrow: async ({ where }) => ({ prize: GIFTS.find((p) => p.id === state.items[where.id].prizeId) }),
      create: async ({ data }) => { state.created.push(data); },
    },
    auditEvent: { create: async ({ data }) => { state.events.push(data.type); } },
    $transaction: (fn) => fn(db),
  };
  state.api = new RoadController(db, { get: async () => road });
  state.road = road;
  /** Подменить полосу с машиной, не трогая остальное. */
  state.crash = (lane) => {
    const saved = JSON.parse(state.rows.get('road.v1.u'));
    saved.game.crash = lane;
    state.rows.set('road.v1.u', JSON.stringify(saved));
  };
  return state;
}
let n = 0;
const k = () => `test-key-${++n}`;
const start = (f, extra = {}) => f.api.start(user, { key: k(), level: 'HARDCORE', amount: 100, fee: 5, ...extra });

test('каждый уровень держит одну и ту же комиссию на любой полосе', () => {
  for (const level of ROAD_LEVEL_IDS) {
    let survive = 1;
    for (let step = 1; step <= ROAD_LEVELS[level].lanes; step++) {
      survive *= 1 - roadRisk(level, step);
      const rtp = survive * roadMult(level, step, 5) / 100;
      assert.ok(rtp <= 0.95 + 1e-9 && rtp > 0.94, `${level} ${step}: ${rtp}`);
      assert.ok(roadMult(level, step, 5) > roadMult(level, step - 1, 5));
    }
    assert.ok(roadMult(level, 1, 5) >= 100);
  }
  assert.equal(roadPayout(99, 158), 156);
});

test('частота машин совпадает с заявленным риском', () => {
  const total = 20000;
  for (const level of ROAD_LEVEL_IDS) {
    let first = 0, passed = 0, expect = 1;
    for (let i = 0; i < total; i++) {
      const lane = roadCrash(`seed-${i}`, level);
      if (lane === 1) first++;
      if (lane === null) passed++;
    }
    for (let s = 1; s <= ROAD_LEVELS[level].lanes; s++) expect *= 1 - roadRisk(level, s);
    assert.ok(Math.abs(first / total - roadRisk(level, 1)) < 0.015);
    assert.ok(Math.abs(passed / total - expect) < 0.015);
  }
});

test('выигрыш начисляется один раз, полоса с машиной не раскрывается заранее', async () => {
  const f = fixture();
  const s = await start(f);
  assert.equal(s.coins, 900);
  assert.equal(s.game.seed, undefined);
  assert.equal('crash' in s.game, false);
  assert.equal('key' in s.game, false);
  f.crash(4);
  const { id } = s.game;
  await assert.rejects(f.api.cash(user, { key: k(), id }));
  await f.api.step(user, { key: k(), id, step: 1 });
  // Дубль запроса не двигает игрока дальше.
  assert.equal((await f.api.step(user, { key: k(), id, step: 1 })).game.steps, 1);
  await assert.rejects(f.api.step(user, { key: k(), id, step: 3 }));
  const two = await f.api.step(user, { key: k(), id, step: 2 });
  assert.equal('crash' in two.game, false);
  const payout = roadPayout(100, roadMult('HARDCORE', 2, 5));
  const [won, again] = await Promise.all([f.api.cash(user, { key: k(), id }), f.api.cash(user, { key: k(), id })]);
  assert.equal(won.game.payout, payout);
  assert.equal(again.coins, 900 + payout);
  assert.equal(f.coins, 900 + payout);
  assert.equal(createHash('sha256').update(won.game.seed).digest('hex'), won.game.hash);
  assert.deepEqual(f.events, ['ROAD_BET', 'ROAD_WIN']);
  // После выплаты ходить нельзя.
  assert.equal((await f.api.step(user, { key: k(), id, step: 3 })).game.steps, 2);
});

test('машина сжигает ставку, забрать уже нельзя', async () => {
  const f = fixture();
  const { game: { id } } = await start(f);
  f.crash(1);
  const lost = await f.api.step(user, { key: k(), id, step: 1 });
  assert.equal(lost.game.status, 'LOST');
  assert.equal(lost.game.steps, 0);
  assert.equal((await f.api.cash(user, { key: k(), id })).coins, 900);
  assert.equal(lost.history[0].payout, 0);
});

test('последняя полоса забирает выигрыш сама', async () => {
  const f = fixture();
  const { game: { id } } = await start(f);
  f.crash(null);
  let s;
  for (let step = 1; step <= ROAD_LEVELS.HARDCORE.lanes; step++) s = await f.api.step(user, { key: k(), id, step });
  assert.equal(s.game.status, 'WON');
  assert.equal(s.coins, 900 + roadPayout(100, roadMult('HARDCORE', 8, 5)));
});

test('старт: повтор ключа, вторая партия, лимиты, баланс и выключатель', async () => {
  const f = fixture();
  const body = { key: 'same-key', level: 'EASY', amount: 50, fee: 5 };
  const [a, b] = await Promise.all([f.api.start(user, body), f.api.start(user, body)]);
  assert.equal(a.game.id, b.game.id);
  assert.equal(f.coins, 950);
  await assert.rejects(start(f));
  for (const extra of [{ amount: 9 }, { amount: 501 }, { fee: 0 }, { level: 'NOPE' }, { amount: 10.5 }]) await assert.rejects(start(fixture(), extra));
  const poor = fixture();
  poor.coins = 20;
  await assert.rejects(start(poor));
  assert.equal(poor.coins, 20);
  await assert.rejects(start(fixture({ enabled: false })));
});

test('смена комиссии не меняет множители начатой партии', async () => {
  const f = fixture();
  const { game: { id } } = await start(f);
  f.crash(null);
  f.road.feePercent = 20;
  await f.api.step(user, { key: k(), id, step: 1 });
  const won = await f.api.cash(user, { key: k(), id });
  assert.equal(won.game.payout, roadPayout(100, roadMult('HARDCORE', 1, 5)));
});

test('подарок полосы не дороже выигрыша, равные чередуются', () => {
  const gifts = GIFTS.map((g) => ({ ...g, value: g.coinValue }));
  for (const level of ROAD_LEVEL_IDS) for (const amount of [10, 37, 500]) {
    roadPrizes(level, amount, 5, gifts).forEach((g, i) => {
      const payout = roadPayout(amount, roadMult(level, i + 1, 5));
      if (g) assert.ok(g.value <= payout);
      else assert.ok(payout < 15);
    });
  }
  const easy = roadPrizes('EASY', 15, 5, gifts).map((g) => g?.id);
  assert.ok(easy.includes('heart') && easy.includes('bear'));
  assert.deepEqual(roadPrizes('HARDCORE', 100, 5, []), Array(8).fill(null));
});

test('выигрыш = подарок в инвентарь + остаток звёздами, один раз', async () => {
  const f = fixture({ giftPrizes: true });
  const { game } = await start(f);
  f.crash(null);
  await f.api.step(user, { key: k(), id: game.id, step: 1 });
  const [won] = await Promise.all([1, 2].map(() => f.api.cash(user, { key: k(), id: game.id })));
  assert.equal(won.game.won.gift.id, 'ring');
  assert.equal(won.game.won.coins, 58);
  assert.equal(f.coins, 958);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].prizeId, 'ring');
});

test('подарок сняли, переоценили или разобрали — весь выигрыш звёздами', async () => {
  for (const spoil of [(p) => { p.coinValue = 90; }, (p) => { p.stock = 0; }]) {
    const f = fixture({ giftPrizes: true });
    const { game } = await start(f);
    f.crash(null);
    spoil(f.prizes.find((p) => p.id === 'ring'));
    await f.api.step(user, { key: k(), id: game.id, step: 1 });
    const won = await f.api.cash(user, { key: k(), id: game.id });
    assert.equal(won.game.won.gift, null);
    assert.equal(f.coins, 900 + 158);
    assert.equal(f.created.length, 0);
  }
});

test('ставка подарком: по его цене, один раз и только своим', async () => {
  const f = fixture();
  await assert.rejects(start(f, { gift: 'own', amount: 20 }));
  await assert.rejects(f.api.start({ ...user, id: 'other' }, { key: k(), level: 'EASY', amount: 15, fee: 5, gift: 'own' }));
  const { game, coins } = await start(f, { gift: 'own', amount: 15 });
  assert.equal(coins, 1000);
  assert.equal(game.stake.id, 'bear');
  f.crash(1);
  await f.api.step(user, { key: k(), id: game.id, step: 1 });
  await assert.rejects(start(f, { gift: 'own', amount: 15 }));
  assert.equal(f.items.own.status, 'EXCHANGED_COINS');
});
