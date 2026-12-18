import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GiftShopService } from '../dist/gifts/gift-shop.service.js';

const telegramGiftId = '5170145012310081615';

function fixture(mode, fail = false, itemId = 'nft') {
  const user = { id: 'u', telegramId: '12345', captchaPassedAt: new Date(), coins: 150 };
  let row;
  const calls = [];
  const inventory = [];
  let prize;
  const db = {
    user: {
      findUniqueOrThrow: async () => user,
      updateMany: async ({ where, data }) => { if (user.coins < where.coins.gte) return { count: 0 }; user.coins -= data.coins.decrement; return { count: 1 }; },
      update: async ({ data }) => { user.coins += data.coins.increment; },
    },
    prize: { upsert: async ({ create }) => (prize = { id: 'prize', ...create }) },
    inventoryItem: { create: async ({ data }) => inventory.push({ ...data, prize }) },
    giftPurchase: {
      count: async () => 0,
      findUnique: async () => row,
      create: async ({ data }) => (row = { id: 'sale', ...data }),
      update: async ({ data }) => Object.assign(row, data),
    },
    $transaction: (arg) => Array.isArray(arg) ? Promise.all(arg) : arg(db),
  };
  const settings = { get: async () => ({
    enabled: true, dailyLimitPerUser: 3, markupPercent: 20, allowedGiftIds: ['other'],
    customItems: [{ id: itemId, type: 'NFT', name: 'Test', priceStars: 99, mode, telegramGiftId, enabled: true }],
  }) };
  const telegram = { enabled: true, raw: { sendGift: async (args) => {
    calls.push(args);
    if (fail) throw new Error('BALANCE_TOO_LOW');
  } } };
  const kv = { getJson: async () => [{ id: telegramGiftId, star_count: 15 }] };
  const notify = { toUser: async () => ({ ok: true }), alertAdmins: async () => {} };
  const shop = new GiftShopService(db, settings, telegram, kv, { event: async () => {} }, notify);
  return { shop, user, calls, inventory, buy: () => shop.buy(user, `item_${itemId}`, 'test-key-001') };
}

test('custom gift uses exact Telegram ID, configured price and one debit on retry', async () => {
  const { shop, user, calls, buy } = fixture('GIFT');
  const catalog = await shop.catalog();
  assert.equal(catalog.items[0].type, 'NFT');
  assert.equal(catalog.gifts.length, 0);
  assert.equal((await buy()).status, 'SENT');
  assert.equal((await buy()).giftId, 'item_nft');
  assert.deepEqual(calls, [{ user_id: 12345, gift_id: telegramGiftId }]);
  assert.equal(user.coins, 51);
});

test('Telegram failure refunds the custom price once', async () => {
  const { user, calls, buy } = fixture('GIFT', true);
  await assert.rejects(buy(), { code: 'GIFT_SHOP_FAILED' });
  assert.equal((await buy()).status, 'FAILED');
  assert.equal(calls.length, 1);
  assert.equal(user.coins, 150);
});

test('manual NFT creates a request without sending a Telegram gift', async () => {
  const { user, calls, buy } = fixture('MANUAL');
  assert.equal((await buy()).status, 'MANUAL');
  assert.equal(calls.length, 0);
  assert.equal(user.coins, 51);
});

test('random NFT purchase credits one withdrawable, exchangeable inventory item', async () => {
  const { user, calls, inventory, buy } = fixture('MANUAL', false, 'random_nft');
  assert.equal((await buy()).status, 'INVENTORY');
  assert.equal((await buy()).status, 'INVENTORY');
  assert.equal(user.coins, 51);
  assert.equal(calls.length, 0);
  assert.equal(inventory.length, 1);
  const { prize, source, idemKey } = inventory[0];
  assert.equal(source, 'PURCHASE');
  assert.equal(idemKey, 'gift-shop:sale');
  assert.equal(prize.type, 'NFT');
  assert.equal(prize.withdrawable, true);
  assert.equal(prize.coinValue, 99);
  assert.equal(prize.starCost, 99);
  assert.equal(prize.enabled, false);
});

test('random NFT cannot be bought without enough balance', async () => {
  const { user, inventory, buy } = fixture('MANUAL', false, 'random_nft');
  user.coins = 10;
  await assert.rejects(buy(), { code: 'NOT_ENOUGH_COINS' });
  assert.equal(user.coins, 10);
  assert.equal(inventory.length, 0);
});

test('grammY receives no arguments for the gift catalog and bot balance', async () => {
  const { Bot } = await import('grammy');
  const bot = new Bot('123:test');
  const calls = [];
  bot.api.config.use((_prev, method, payload) => {
    calls.push([method, payload]);
    return { ok: true, result: method === 'getAvailableGifts' ? { gifts: [] } : { amount: 42 } };
  });
  const shop = new GiftShopService(null, null, { enabled: true, raw: bot.api.raw }, { setJson: async () => {} }, null, null);
  assert.deepEqual(await shop.telegramGifts(true), []);
  assert.equal(await shop.botBalance(), 42);
  assert.deepEqual(calls, [['getAvailableGifts', {}], ['getMyStarBalance', {}]]);
});
