// Покупка подарков за звёзды: списание ровно один раз и откат при ошибке sendGift.
// node --test apps/api/test/ (после `pnpm --filter @fw/api build`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = fileURLToPath(new URL('.', import.meta.url));
const path = ['../dist/gifts/gift-shop.core.js', '../dist/src/gifts/gift-shop.core.js'].find((p) => existsSync(here + p));
const { buyCore, priceWithMarkup, GiftShopError } = require(path);

/** Мок «базы» и Telegram с той же семантикой, что у Prisma (updateMany where coins >= price). */
function world({ coins = 100, sendFails = null } = {}) {
  const db = { coins, rows: new Map(), sent: [] };
  let n = 0;
  const deps = {
    async findByKey(key) { return db.rows.get(key) ?? null; },
    async debit(_u, price, giftId, key) {
      if (db.coins < price) return null;
      db.coins -= price;
      const row = { id: `p${++n}`, giftId, priceStars: price, status: 'PENDING', key };
      db.rows.set(key, row);
      return row;
    },
    async sendGift(tg, giftId) { if (sendFails) throw new Error(sendFails); db.sent.push([tg, giftId]); },
    async markSent(id) { for (const r of db.rows.values()) if (r.id === id) r.status = 'SENT'; },
    async refund(_u, price, id, error) { db.coins += price; for (const r of db.rows.values()) if (r.id === id) { r.status = 'FAILED'; r.error = error; } },
  };
  return { db, deps };
}

const input = { userId: 'u1', telegramId: '42', giftId: 'g1', price: 30, key: 'u1:abcdefgh' };

test('покупка списывает ровно цену и отправляет подарок', async () => {
  const { db, deps } = world();
  const r = await buyCore(deps, input);
  assert.equal(r.purchase.status, 'SENT');
  assert.equal(db.coins, 70);
  assert.deepEqual(db.sent, [['42', 'g1']]);
});

test('повтор с тем же ключом не списывает второй раз', async () => {
  const { db, deps } = world();
  await buyCore(deps, input);
  const again = await buyCore(deps, input);
  assert.equal(again.duplicate, true);
  assert.equal(db.coins, 70);
  assert.equal(db.sent.length, 1);
});

test('ошибка sendGift: звёзды возвращаются, запись FAILED', async () => {
  const { db, deps } = world({ sendFails: 'Bad Request: STARGIFT_INVALID' });
  await assert.rejects(buyCore(deps, input), (e) => e instanceof GiftShopError && e.code === 'SEND_FAILED');
  assert.equal(db.coins, 100);
  assert.equal(db.rows.get(input.key).status, 'FAILED');
});

test('у бота нет звёзд: понятная ошибка и откат', async () => {
  const { db, deps } = world({ sendFails: 'Bad Request: BALANCE_TOO_LOW' });
  await assert.rejects(buyCore(deps, input), (e) => e.code === 'BOT_NO_STARS');
  assert.equal(db.coins, 100);
});

test('не хватает звёзд: ничего не списано и не отправлено', async () => {
  const { db, deps } = world({ coins: 10 });
  await assert.rejects(buyCore(deps, input), (e) => e.code === 'INSUFFICIENT');
  assert.equal(db.coins, 10);
  assert.equal(db.sent.length, 0);
});

test('наценка округляется вверх', () => {
  assert.equal(priceWithMarkup(15, 0), 15);
  assert.equal(priceWithMarkup(15, 10), 17);
  assert.equal(priceWithMarkup(100, 25), 125);
});
