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
  const s = { calls: [], paid: false, dead: false };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    s.calls.push({ url: String(url), headers: init.headers, body });
    if (s.dead) throw new Error('offline');
    if (Object.values(init.headers).some((h) => String(h).includes('bad-token'))) return json({ message: 'nope' }, 401);
    const u = new URL(url);
    switch (`${u.host}${u.pathname}`) {
      case 'pay.crypt.bot/api/getMe': return json({ ok: true, result: { app_id: 1, name: 'Shop' } });
      case 'pay.crypt.bot/api/getCurrencies': return json({ ok: true, result: [{ code: 'USDT' }, { code: 'TON' }] });
      case 'pay.crypt.bot/api/createInvoice': return json({ ok: true, result: { invoice_id: 55, bot_invoice_url: 'https://t.me/CryptoBot?start=x', mini_app_invoice_url: 'https://t.me/CryptoBot/app?startapp=x' } });
      case 'pay.crypt.bot/api/getInvoices': return json({ ok: true, result: { items: [{ invoice_id: 55, status: s.paid ? 'paid' : 'active' }] } });
      case 'pay.api.xrocket.exchange/api/v1/app-info': return json({ id: 'a', name: 'Rocket' });
      case 'pay.api.xrocket.exchange/api/v1/currencies': return json([{ code: 'USDT' }, { code: 'GRAM' }]);
      case 'pay.api.xrocket.exchange/api/v1/invoices': return json({ id: 'inv1', status: 'active', links: { telegramBotLink: 'https://t.me/xRocket?start=inv1' } }, 201);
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
  const f = { rows: new Map(), payments: [], coins: 0, spent: 0, events: 0, features: { topup: true } };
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
    user: { update: async ({ data }) => { f.coins += data.coins.increment; f.spent += data.starsSpent.increment; } },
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
  await assert.rejects(f.api.connect('cryptobot', 'bad-token-123'), /Ключ не подходит/);
  assert.deepEqual((await f.api.methods()).providers, []);
  await f.api.connect('cryptobot', 'good-token-1');
  assert.ok(![...f.rows.values()].join().includes('good-token-1'));
  assert.ok(!JSON.stringify([await f.api.admin(), await f.api.methods()]).includes('good-token-1'));
  assert.deepEqual((await f.make().methods()).providers, ['cryptobot']);
  f.features.topup = false;
  await assert.rejects(f.api.create(user, { provider: 'cryptobot', asset: 'GRAM', stars: 100 }));
  f.features.topup = true;
  await f.api.disconnect('cryptobot');
  await assert.rejects(f.api.create(user, { provider: 'cryptobot', asset: 'GRAM', stars: 100 }));
});

for (const [provider, asset, coins] of [['cryptobot', 'GRAM', 105], ['cryptobot', 'USDT', 100], ['xrocket', 'GRAM', 105], ['wallet', 'GRAM', 100]]) {
  test(`${provider} ${asset}: начисление только после оплаты и один раз`, async (t) => {
    const s = services(t);
    const f = fixture();
    await f.api.connect(provider, 'good-token-1');
    await assert.rejects(f.api.create(user, { provider, asset, stars: 49 }));
    const inv = await f.api.create(user, { provider, asset, stars: 100 });
    assert.match(inv.link, /^https:\/\/t\.me\//);
    const sent = s.calls.findLast((c) => c.body).body;
    if (provider === 'cryptobot') assert.deepEqual([sent.fiat, sent.amount, sent.accepted_assets, sent.expires_in], ['USD', '1.50', asset === 'GRAM' ? 'TON' : 'USDT', 3600]);
    if (provider === 'xrocket') assert.deepEqual([sent.priceAmount, sent.payCurrencies, sent.expiresIn], ['1.50', ['GRAM'], 3_600_000]);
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
