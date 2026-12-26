import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { RoadController } = require('../dist/api/road.controller.js');
const { roadCrash } = require('../dist/game/road-fair.js');
const { ROAD_LEVELS, ROAD_LEVEL_IDS, roadTable, roadReturns, roadPayout, roadPrizes, roadTableError, DEFAULT_SETTINGS } = require('@fw/shared');

const LEVELS = DEFAULT_SETTINGS.road.levels;
const M = Object.fromEntries(ROAD_LEVEL_IDS.map((id) => [id, LEVELS[id].mults]));
const user = { id: 'u', coins: 1000 };
const gift = (id, coinValue, stock = null) => ({ id, name: id, imageUrl: `/prizes/${id}.webp`, coinValue, stock });
const GIFTS = [gift('heart', 15), gift('bear', 15), gift('rose', 25), gift('ring', 100)];

function fixture(settings = {}) {
  const state = { rows: new Map(), coins: 1000, events: [], items: { own: { userId: 'u', status: 'OWNED', prizeId: 'bear' } }, created: [], prizes: GIFTS.map((p) => ({ ...p })) };
  const road = { enabled: true, minBet: 10, maxBet: 500, giftPrizes: false, levels: structuredClone(LEVELS), ...settings };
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
const start = (f, extra = {}) => f.api.start(user, { key: k(), level: 'HARDCORE', amount: 100, mults: M[extra.level] ?? M.HARDCORE, ...extra });

test('настройки по умолчанию и автозаполнение: до ×2 трудно дойти, дальше возврат одинаков', () => {
  assert.deepEqual(ROAD_LEVEL_IDS.map((id) => M[id][0]), [107, 113, 120, 134]);
  for (const level of ROAD_LEVEL_IDS) {
    assert.equal(roadTableError(level, LEVELS[level], 500), null);
    for (const [hit, fee] of [[LEVELS[level].hits[0], 60], [30, 10]]) {
      const table = roadTable(level, hit, fee);
      assert.equal(table.hits.length, ROAD_LEVELS[level].lanes);
      roadReturns(table).forEach((r, i, all) => {
        const at = `${level} ${hit} ${i} ${r}`;
        assert.ok(r > 1 - fee / 100 - 0.011 && r < 1 && (!i || r <= all[i - 1] + 0.011), at);
        if (table.mults[i] >= 200) assert.ok(r <= 1 - fee / 100 + 1e-9, at);
      });
    }
  }
  // До ×2 доходит не больше 20% партий на любой сложности.
  for (const { hits, mults } of Object.values(LEVELS)) {
    let survive = 1;
    for (let i = 0; i < mults.length; i++) {
      survive *= 1 - hits[i] / 100;
      if (mults[i] >= 200) break;
    }
    assert.ok(survive < 0.21);
  }
  assert.equal(roadPayout(99, 158), 156);
});

test('частота машин на каждой полосе совпадает с таблицей', () => {
  const total = 40000, hits = [0, 50, 10, 95];
  const at = [0, 0, 0, 0, 0];
  for (let i = 0; i < total; i++) at[(roadCrash(`seed-${i}`, hits) ?? 5) - 1]++;
  [0, 0.5, 0.05, 0.4275, 0.0225].forEach((p, i) => assert.ok(Math.abs(at[i] / total - p) < 0.01, `${i}: ${at[i] / total}`));
});

test('выигрыш начисляется один раз, полоса с машиной не раскрывается заранее', async () => {
  const f = fixture();
  const s = await start(f);
  assert.equal(s.coins, 900);
  assert.equal(s.game.seed, undefined);
  assert.equal('crash' in s.game, false);
  assert.equal('key' in s.game, false);
  assert.equal(JSON.stringify(s).includes('hits'), false);
  // Хеш связывает настоящую полосу и seed; дальше полоса подменяется только ради сценария.
  const { crash, seed } = JSON.parse(f.rows.get('road.v1.u')).game;
  assert.equal(createHash('sha256').update(`${crash ?? 0}:${seed}`).digest('hex'), s.game.hash);
  f.crash(4);
  const { id } = s.game;
  await assert.rejects(f.api.cash(user, { key: k(), id }));
  await f.api.step(user, { key: k(), id, step: 1 });
  // Дубль запроса не двигает игрока дальше.
  assert.equal((await f.api.step(user, { key: k(), id, step: 1 })).game.steps, 1);
  await assert.rejects(f.api.step(user, { key: k(), id, step: 3 }));
  const two = await f.api.step(user, { key: k(), id, step: 2 });
  assert.equal('crash' in two.game, false);
  const payout = roadPayout(100, M.HARDCORE[1]);
  const [won, again] = await Promise.all([f.api.cash(user, { key: k(), id }), f.api.cash(user, { key: k(), id })]);
  assert.equal(won.game.payout, payout);
  assert.equal(again.coins, 900 + payout);
  assert.equal(f.coins, 900 + payout);
  assert.equal(won.game.seed, seed);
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
  assert.equal(s.coins, 900 + roadPayout(100, M.HARDCORE[7]));
});

test('старт: повтор ключа, вторая партия, лимиты, баланс и выключатель', async () => {
  const f = fixture();
  const body = { key: 'same-key', level: 'EASY', amount: 50, mults: M.EASY };
  const [a, b] = await Promise.all([f.api.start(user, body), f.api.start(user, body)]);
  assert.equal(a.game.id, b.game.id);
  assert.equal(f.coins, 950);
  await assert.rejects(start(f));
  for (const extra of [{ amount: 9 }, { amount: 501 }, { mults: [] }, { level: 'NOPE' }, { amount: 10.5 }]) await assert.rejects(start(fixture(), extra));
  const poor = fixture();
  poor.coins = 20;
  await assert.rejects(start(poor));
  assert.equal(poor.coins, 20);
  await assert.rejects(start(fixture({ enabled: false })));
});

test('смена таблицы: начатая партия по старым множителям, новая — только с новыми', async () => {
  const f = fixture();
  const { game: { id } } = await start(f);
  f.crash(null);
  const mults = [200, 300, 400, 500, 600, 700, 800, 5000];
  f.road.levels.HARDCORE = { hits: Array(8).fill(0), mults };
  await f.api.step(user, { key: k(), id, step: 1 });
  const won = await f.api.cash(user, { key: k(), id });
  assert.equal(won.game.payout, roadPayout(100, M.HARDCORE[0]));
  await assert.rejects(start(f));
  assert.deepEqual(won.mults.HARDCORE, mults);
  const next = await start(f, { mults });
  // Шанс наезда 0% на всех полосах: доходит до конца и получает ×50.
  let s;
  for (let step = 1; step <= 8; step++) s = await f.api.step(user, { key: k(), id: next.game.id, step });
  assert.equal(s.game.payout, 5000);
  assert.equal(s.game.crash, null);
});

test('подарок полосы не дороже выигрыша, равные чередуются', () => {
  const gifts = GIFTS.map((g) => ({ ...g, value: g.coinValue }));
  for (const level of ROAD_LEVEL_IDS) for (const amount of [10, 37, 500]) {
    roadPrizes(amount, M[level], gifts).forEach((g, i) => {
      const payout = roadPayout(amount, M[level][i]);
      if (g) assert.ok(g.value <= payout);
      else assert.ok(payout < 15);
    });
  }
  const easy = roadPrizes(15, M.EASY, gifts).map((g) => g?.id);
  assert.ok(easy.includes('heart') && easy.includes('bear'));
  assert.deepEqual(roadPrizes(100, M.HARDCORE, []), Array(8).fill(null));
});

test('выигрыш = подарок в инвентарь + остаток звёздами, один раз', async () => {
  const f = fixture({ giftPrizes: true });
  const { game } = await start(f);
  f.crash(null);
  await f.api.step(user, { key: k(), id: game.id, step: 1 });
  const [won] = await Promise.all([1, 2].map(() => f.api.cash(user, { key: k(), id: game.id })));
  assert.equal(won.game.won.gift.id, 'ring');
  assert.equal(won.game.won.coins, 34);
  assert.equal(f.coins, 934);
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
    assert.equal(f.coins, 900 + 134);
    assert.equal(f.created.length, 0);
  }
});

test('ставка подарком: по его цене, один раз и только своим', async () => {
  const f = fixture();
  await assert.rejects(start(f, { gift: 'own', amount: 20 }));
  await assert.rejects(f.api.start({ ...user, id: 'other' }, { key: k(), level: 'EASY', amount: 15, mults: M.EASY, gift: 'own' }));
  const { game, coins } = await start(f, { gift: 'own', amount: 15 });
  assert.equal(coins, 1000);
  assert.equal(game.stake.id, 'bear');
  f.crash(1);
  await f.api.step(user, { key: k(), id: game.id, step: 1 });
  await assert.rejects(start(f, { gift: 'own', amount: 15 }));
  assert.equal(f.items.own.status, 'EXCHANGED_COINS');
});

test('админка: недопустимые таблицы отклоняются, остальное свободно', () => {
  const free = { hits: [90, 0, 5.5, 1, 1, 1, 1, 1], mults: [100, 100, 777, 800, 900, 1000, 1100, 1200] };
  const bad = (patch) => roadTableError('HARDCORE', { ...free, ...patch }, 500);
  const at = (key, i, v) => ({ [key]: free[key].map((x, n) => (n === i ? v : x)) });
  assert.equal(bad({}), null);
  assert.match(roadTableError('HARDCORE', undefined, 500), /для всех полос/);
  assert.match(bad({ hits: [1] }), /для всех полос/);
  for (const v of [96, -1, NaN, null, '5']) assert.match(bad(at('hits', 2, v)), /полоса 3: шанс/);
  for (const v of [99, 150.5, NaN, null]) assert.match(bad(at('mults', 0, v)), /полоса 1: множитель/);
  assert.match(bad(at('mults', 3, 500)), /полоса 4/);
  assert.match(bad(at('mults', 7, 3_000_000)), /может дойти/);
});
