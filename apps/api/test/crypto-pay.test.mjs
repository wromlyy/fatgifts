import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { CryptoPayService } = require('../dist/payments/crypto-pay.service.js');
const { CRYPTO_API } = require('../dist/payments/crypto-providers.js');
const { cryptoTopup } = require('@fw/shared');

const user = { id: 'u', telegramId: '777' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Поддельные сервисы оплаты с ответами по их документации. */
function services(t) {
  const s = { calls: [], paid: false, dead: false, rates: { GRAM: '1.6', BTC: '90000' }, refuse: () => false };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    s.calls.push({ url: String(url), headers: init.headers, body });
    if (s.dead) throw new Error('offline');
    if (Object.values(init.headers).some((h) => String(h).includes('bad-token'))) return json({ message: 'nope' }, 401);
    const u = new URL(url);
    switch (`${u.host}${u.pathname}`) {
      case 'pay.api.xrocket.exchange/api/v1/app-info': return json({ id: 'a', name: 'Rocket' });
      case 'pay.api.xrocket.exchange/api/v1/currencies': return json([{ code: 'USDT' }, { code: 'GRAM' }]);
      case 'pay.api.xrocket.exchange/api/v1/rates': return json(Object.entries(s.rates).map(([currency, rate]) => ({ currency, rate })));
      case 'pay.api.xrocket.exchange/api/v1/invoices': if (s.refuse(body)) return json({ title: 'Not Implemented', detail: 'Not Implemented' }, 500); return json({ id: 'inv1', status: 'active', links: { telegramBotLink: 'https://t.me/xRocket?start=inv1' } }, 201);
      case 'pay.api.xrocket.exchange/api/v1/invoice': return json({ id: 'inv1', status: s.paid ? 'paid' : 'partially_paid' });
      case 'pay.wallet.tg/wpay/store-api/v1/reconciliation/order-amount': return json({ data: { totalAmount: 0 } });
      case 'pay.wallet.tg/wpay/store-api/v1/order': return json({ status: 'SUCCESS', data: { id: 99, directPayLink: 'https://t.me/wallet/start?startapp=x' } });
      case 'pay.wallet.tg/wpay/store-api/v1/order/preview': return json({ data: { id: 99, status: s.paid ? 'PAID' : 'ACTIVE' } });
      default: return json({}, 404);
    }
  });
  return s;
}

function fixture() {
  const f = { rows: new Map(), payments: [], coins: 0, spins: 0, spent: 0, events: 0, features: { topup: true }, pkg: { id: 'pk', spins: 5, bonusSpins: 1, coins: 0, priceStars: 60, isPromo: false, enabled: true } };
  const match = (p, w) => p.id === w.id && (!w.status || p.status === w.status);
  const db = {
    systemMeta: {
      findUnique: async ({ where }) => f.rows.has(where.key) ? { value: f.rows.get(where.key) } : null,
      upsert: async ({ where, update }) => { f.rows.set(where.key, update.value); },
    },
    payment: {
      create: async ({ data }) => { const p = { id: `p${f.payments.length}`, status: 'PENDING', providerChargeId: null, ...data }; f.payments.push(p); return p; },
      update: async ({ where, data }) => Object.assign(f.payments.find((p) => p.id === where.id), data),
      updateMany: async ({ where, data }) => { const p = f.payments.find((x) => match(x, where)); if (p) Object.assign(p, data); return { count: p ? 1 : 0 }; },
      findMany: async () => f.payments.filter((p) => p.status === 'PENDING').map((p) => ({ ...p })),
    },
    user: { update: async ({ data }) => { f.coins += data.coins.increment; f.spins += data.paidSpins.increment; f.spent += data.starsSpent.increment; } },
    starPackage: { findFirst: async ({ where }) => [f.pkg].find((p) => p.id === where.id && p.enabled) ?? null },
    $transaction: (fn) => fn(db),
  };
  const settings = { crypto: { usdPerStar: 0.015, gramBonusPercent: 5, minStars: 50, maxStars: 10000 }, economy: { coinsPerStar: 1 } };
  f.make = () => new CryptoPayService(db, { get: async (k) => k === 'features' ? f.features : settings[k] }, { key: 'ab'.repeat(32) }, { emit: () => f.events++ });
  f.api = f.make();
  return f;
}

test('цена вверх до цента, бонус Gram вниз до целого', () => {
  const m = { usdPerStar: 0.015, gramBonusPercent: 5, coinsPerStar: 1 };
  assert.deepEqual(cryptoTopup(m, 100, true), { usd: '1.50', coins: 105 });
  assert.deepEqual(cryptoTopup(m, 100, false), { usd: '1.50', coins: 100 });
  assert.deepEqual(cryptoTopup(m, 51, true), { usd: '0.77', coins: 53 });
});

test('ключ проверяется, хранится зашифрованным и наружу не отдаётся', async (t) => {
  services(t);
  const f = fixture();
  await assert.rejects(f.api.connect('xrocket', 'bad-token-123'), /Ключ не подходит/);
  assert.deepEqual((await f.api.methods()).providers, []);
  await f.api.connect('xrocket', 'good-token-1');
  assert.ok(![...f.rows.values()].join().includes('good-token-1'));
  assert.ok(!JSON.stringify([await f.api.admin(), await f.api.methods()]).includes('good-token-1'));
  assert.deepEqual((await f.make().methods()).providers, ['xrocket']);
  f.features.topup = false;
  await assert.rejects(f.api.create(user, { provider: 'xrocket', asset: 'GRAM', stars: 100 }));
  f.features.topup = true;
  await f.api.disconnect('xrocket');
  await assert.rejects(f.api.create(user, { provider: 'xrocket', asset: 'GRAM', stars: 100 }));
});

for (const [provider, asset, coins] of [['xrocket', 'GRAM', 105], ['xrocket', 'USDT', 100], ['wallet', 'GRAM', 100]]) {
  test(`${provider} ${asset}: начисление только после оплаты и один раз`, async (t) => {
    const s = services(t);
    const f = fixture();
    await f.api.connect(provider, 'good-token-1');
    await assert.rejects(f.api.create(user, { provider, asset, stars: 49 }));
    const inv = await f.api.create(user, { provider, asset, stars: 100 });
    assert.match(inv.link, /^https:\/\/t\.me\//);
    const sent = s.calls.findLast((c) => c.body).body;
    if (provider === 'xrocket') assert.deepEqual([sent.priceAmount, sent.priceCurrency, sent.payCurrencies, sent.expiresIn], [asset === 'GRAM' ? '0.9375' : '1.50', asset, [asset], 3_600_000]);
    if (provider === 'wallet') assert.deepEqual([sent.amount, sent.customerTelegramUserId], [{ currencyCode: 'USD', amount: '1.50' }, 777]);
    await f.make().tick();
    assert.equal(f.coins, 0);
    s.paid = true;
    // Два процесса увидели оплату одновременно.
    await Promise.all([f.make().tick(), f.make().tick()]);
    await f.make().tick();
    assert.equal(f.coins, coins);
    assert.equal(f.spent, 100);
    assert.equal(f.events, 1);
  });
}

test('сбой сервиса: счёт не создаётся молча и не теряется при проверке', async (t) => {
  const s = services(t);
  const f = fixture();
  await f.api.connect('xrocket', 'good-token-1');
  await f.api.create(user, { provider: 'xrocket', asset: 'USDT', stars: 100 });
  s.dead = true;
  await assert.rejects(f.api.create(user, { provider: 'xrocket', asset: 'USDT', stars: 100 }), /не отвечает/);
  assert.equal(f.payments[1].status, 'FAILED');
  await f.make().tick();
  assert.equal(f.payments[0].status, 'PENDING');
  s.dead = false;
  s.paid = true;
  await f.make().tick();
  assert.equal(f.coins, 100);
  assert.equal(await CRYPTO_API.xrocket.status('good-token-1', 'inv1'), 'PAID');
});

test('xrocket: курс в обе стороны, без курса счёт не выставляется', async (t) => {
  const s = services(t);
  const create = () => CRYPTO_API.xrocket.create('good-token-1', { paymentId: 'p', usd: '1.50', asset: 'GRAM', telegramId: '7', ttlSec: 60, description: 'x' });
  s.rates = { GRAM: '0.625', BTC: '0.00001' };
  await create();
  assert.equal(s.calls.at(-1).body.priceAmount, '0.9375');
  for (const rates of [{ BTC: '90000' }, { GRAM: '1.6' }, { GRAM: '0', BTC: '90000' }]) {
    s.rates = rates;
    await assert.rejects(create(), /Нет курса Gram/);
  }
});

test('xrocket: отказ 500 — один повтор без выбора монет, потом понятная ошибка', async (t) => {
  const s = services(t);
  const create = () => CRYPTO_API.xrocket.create('good-token-1', { paymentId: 'p', usd: '1.50', asset: 'USDT', telegramId: '7', ttlSec: 60, description: 'x' });
  const sent = () => s.calls.filter((c) => c.body).map((c) => c.body);
  s.refuse = (b) => Boolean(b.payCurrencies);
  assert.equal((await create()).id, 'inv1');
  assert.deepEqual(sent().map((b) => [b.clientInvoiceId, b.priceCurrency]), [['p', 'USDT'], ['p-2', 'USDT']]);
  s.calls.length = 0;
  s.refuse = () => true;
  await assert.rejects(create(), /ошибку 500: Not Implemented$/);
  assert.equal(sent().length, 2);
});

test('пакет круток за крипту: без бонуса Gram, крутки один раз, состав фиксирован в счёте', async (t) => {
  const s = services(t);
  const f = fixture();
  await f.api.connect('xrocket', 'good-token-1');
  const buy = () => f.api.create(user, { provider: 'xrocket', asset: 'GRAM', packageId: 'pk' });
  await buy();
  assert.deepEqual([f.payments[0].purpose, f.payments[0].packageId, f.payments[0].amountStars], ['SPIN_PACKAGE', 'pk', 60]);
  assert.equal(s.calls.at(-1).body.priceAmount, '0.5625');
  f.pkg.spins = 500;
  s.paid = true;
  await Promise.all([f.make().tick(), f.make().tick()]);
  assert.deepEqual([f.spins, f.coins, f.spent, f.events], [6, 0, 60, 1]);
  f.pkg.priceStars = 10;
  await assert.rejects(buy(), /Сумма от 50/);
  f.pkg.enabled = false;
  await assert.rejects(buy());
  assert.equal(f.payments.length, 1);
});
