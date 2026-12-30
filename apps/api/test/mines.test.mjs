import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { MinesController } = require('../dist/api/mines.controller.js');
const { minesField, simulateMines } = require('../dist/game/mines-fair.js');
const { DEFAULT_SETTINGS, minesMult, minesPayout, minesRulesError, minesSurvive } = require('@fw/shared');

const R = { ...DEFAULT_SETTINGS.mines, rtp: 90 };
const user = { id: 'u', telegramId: '777', coins: 1000 };

function fixture(settings = {}, games = {}) {
  let s = { rows: {}, coins: 1000, item: { status: 'OWNED', value: 25 }, events: [], log: [] };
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
    inventoryItem: {
      updateMany: async ({ where, data }) => (s.item.status === 'OWNED' && s.item.value === where.prize.coinValue ? ((s.item.status = data.status), { count: 1 }) : { count: 0 }),
      findUniqueOrThrow: async () => ({ prize: { id: 'rose', slug: 'rose', name: 'Роза', imageUrl: '/r', coinValue: 25 } }),
    },
    auditEvent: { create: async ({ data }) => { s.events.push(data.type); s.log.push(data); }, findMany: async () => s.log },
    $transaction: async (fn) => { const before = structuredClone(s); try { return await fn(db); } catch (e) { s = before; throw e; } },
  };
  const rules = { ...R, ...settings };
  const api = new MinesController(db, { get: async (k) => (k === 'games' ? games : rules) });
  let n = 0;
  return {
    get s() { return s; }, api,
    start: (extra = {}) => { const mines = extra.mines ?? 3; return api.start(user, { key: `test-key-${++n}`, mines, amount: 20, rtp: rules.rtps.find((x) => x.mines === mines)?.rtp ?? rules.rtp, maxWin: rules.maxWin, ...extra }); },
    get field() { return JSON.parse(s.rows['mines.v1.u']).game.field; },
    get safe() { const f = this.field; return Array.from({ length: 25 }, (_, i) => i).filter((i) => !f.includes(i)); },
  };
}

test('множители: RTP одинаков на любом шаге, больше мин — больше множитель', () => {
  assert.equal(minesRulesError(R), null);
  assert.equal(minesMult(3, 1, 90), 102);
  assert.equal(minesMult(24, 1, 90), 2250);
  for (let mines = 1; mines <= 24; mines++) {
    let last = 0;
    for (let k = 1; k <= 25 - mines; k++) {
      const mult = minesMult(mines, k, 90);
      assert.ok(mult > last && mult * minesSurvive(mines, k) <= 90 + 1e-4 && (mult + 1) * minesSurvive(mines, k) > 90 - 1e-4, `${mines}/${k}`);
      last = mult;
    }
    // Даже на самом низком RTP полностью открытое поле даёт больше ставки.
    assert.ok(minesMult(mines, 25 - mines, 5) > 100);
  }
  for (const bad of [{ rtp: 4 }, { rtp: NaN }, { maxMines: 25 }, { minMines: 0 }, { minMines: 9, maxMines: 5 }, { maxWin: 500 }, { rtps: [{ mines: 25, rtp: 90 }] }, { rtps: [{ mines: 3, rtp: 90 }, { mines: 3, rtp: 80 }] }]) assert.ok(minesRulesError({ ...R, ...bad }), JSON.stringify(bad));
});

test('поле: нужное число разных мин, каждая клетка одинаково часто', () => {
  const hits = new Array(25).fill(0);
  for (let i = 0; i < 25_000; i++) for (const c of minesField(5)) hits[c]++;
  for (const h of hits) assert.ok(Math.abs(h - 5000) < 350, String(h));
  for (let m = 1; m <= 24; m++) assert.equal(new Set(minesField(m)).size, m);
});

test('партия: кепки, забрал выигрыш, повторы ничего не меняют, хеш сходится', async () => {
  const f = fixture();
  let v = await f.start();
  assert.equal(v.coins, 980);
  assert.equal(v.game.field, undefined);
  assert.equal(v.game.seed, undefined);
  await assert.rejects(f.start());
  const { id, hash } = v.game;
  await assert.rejects(f.api.cash(user, { id }));
  const [a, b, c] = f.safe;
  for (const cell of [a, b, b, c]) v = await f.api.open(user, { id, cell });
  assert.deepEqual(v.game.opened, [a, b, c]);
  v = await f.api.cash(user, { id });
  const payout = minesPayout({ mines: 3, amount: 20, rtp: 90, maxWin: R.maxWin }, 3);
  assert.equal(v.coins, 980 + payout);
  assert.equal(createHash('sha256').update(`${v.game.field.join(',')}:${v.game.seed}`).digest('hex'), hash);
  assert.equal((await f.api.cash(user, { id })).coins, 980 + payout);
  assert.equal((await f.api.open(user, { id, cell: v.game.field[0] })).game.status, 'WON');
  assert.deepEqual(f.s.events, ['MINES_BET', 'MINES_WIN']);
});

test('мина сжигает ставку, подарок списывается, последняя клетка и потолок платят сами', async () => {
  const f = fixture();
  let v = await f.start({ amount: 25, gift: 'own' });
  assert.equal(f.s.item.status, 'EXCHANGED_COINS');
  v = await f.api.open(user, { id: v.game.id, cell: f.field[0] });
  assert.equal(v.game.status, 'LOST');
  assert.equal(v.coins, 1000);
  assert.equal(v.history[0].opened, 0);
  await assert.rejects(f.start({ amount: 25, gift: 'own' }));
  v = await f.start({ mines: 24 });
  v = await f.api.open(user, { id: v.game.id, cell: f.safe[0] });
  assert.equal(v.game.status, 'WON');
  assert.equal(v.coins, 980 + 450);
  v = await f.start({ mines: 24, amount: 500 });
  v = await f.api.open(user, { id: v.game.id, cell: f.safe[0] });
  assert.equal(v.game.payout, R.maxWin);
});

test('нельзя: чужой RTP, ставка и мины вне границ, выключенная игра', async () => {
  const f = fixture({ maxMines: 10, rtps: [{ mines: 5, rtp: 50 }] });
  assert.equal((await f.api.state(user)).rtps[4], 50);
  for (const extra of [{ rtp: 99 }, { maxWin: 9999 }, { mines: 5, rtp: 90 }, { mines: 11 }, { amount: 5 }, { amount: 501 }]) await assert.rejects(f.start(extra), JSON.stringify(extra));
  assert.equal((await f.start({ mines: 5 })).game.rtp, 50);
  await assert.rejects(fixture({ enabled: false }).start());
});

test('проверка в админке сходится с RTP', async () => {
  const count = 60_000;
  const rows = await simulateMines(5, 100, { ...R, rtp: 80 }, count);
  assert.ok(rows.length > 5);
  for (const { opened, payout, won } of rows.slice(0, 5)) {
    const rtp = (won * payout) / (count * 100);
    assert.ok(Math.abs(rtp - 0.8) < 0.04, `${opened}: ${rtp}`);
  }
});

test('защита: закрытому игроку ставка не принимается, дневной предел останавливает после выигрыша', async () => {
  const closed = fixture({}, { blocked: ['777'], dayWin: 0 });
  await assert.rejects(closed.start());
  assert.equal(closed.s.coins, 1000);
  await fixture({}, { blocked: ['778'], dayWin: 0 }).start();

  const f = fixture({}, { blocked: [], dayWin: 100 });
  let v = await f.start();
  v = await f.api.open(user, { id: v.game.id, cell: f.field[0] });
  v = await f.start({ mines: 24 });
  v = await f.api.open(user, { id: v.game.id, cell: f.safe[0] });
  // −20 за первую партию и +430 за вторую.
  assert.equal(v.coins, 1000 - 20 - 20 + 450);
  await assert.rejects(f.start());
  assert.equal(f.s.coins, v.coins);
});

test('RTP по умолчанию: ×2 на трёх минах только с восьмой кепки', () => {
  const { rtp } = DEFAULT_SETTINGS.mines;
  assert.ok(minesMult(3, 7, rtp) < 200 && minesMult(3, 8, rtp) >= 200);
});
