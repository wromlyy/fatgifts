// Передача NFT победителю с моком подарочного аккаунта: node --test apps/api/test/ (после сборки api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { pickOwnedNft, cooldownSeconds } = require('../dist/gifts/nft-transfer.core.js');
const { sendNftVia } = require('../dist/gifts/gift-sender.js');

const user = { id: 'u1', telegramId: '42', username: 'winner' };

test('поиск NFT на аккаунте: slug с номером и без, регистр не важен', () => {
  const gifts = [
    { slug: null, num: null, msgId: 1, transferStars: 0, canTransferAt: null },
    { slug: 'PlushPepe-7', num: 7, msgId: 2, transferStars: 25, canTransferAt: null },
    { slug: 'durovscap', num: 3, msgId: 3, transferStars: 0, canTransferAt: null },
  ];
  assert.deepEqual(pickOwnedNft(gifts, 'plushpepe', 7), { msgId: 2, transferStars: 25, canTransferAt: null });
  assert.equal(pickOwnedNft(gifts, 'DurovsCap', 3).msgId, 3);
  assert.equal(pickOwnedNft(gifts, 'PlushPepe', 1), null);
  assert.equal(cooldownSeconds(null), 0);
  assert.equal(cooldownSeconds(1000, 900_000), 100);
});

test('NFT на аккаунте → отправлен', async () => {
  const calls = [];
  const account = { async transferNft(u, slug, num) { calls.push([u.telegramId, slug, num]); return { stars: 25 }; } };
  const out = await sendNftVia(account, user, 'PlushPepe', 7);
  assert.deepEqual(out, { ok: true, stars: 25 });
  assert.deepEqual(calls, [['42', 'PlushPepe', 7]]);
});

test('NFT нет на аккаунте → ручная выдача, без повтора и без возврата в копилку', async () => {
  const account = { async transferNft() { throw Object.assign(new Error('NFT_NOT_OWNED'), { errorMessage: 'NFT_NOT_OWNED' }); } };
  const out = await sendNftVia(account, user, 'PlushPepe', 7);
  assert.equal(out.ok, false);
  assert.equal(out.manual, true);
  assert.equal(out.code, 'NFT_NOT_OWNED');
  assert.equal(out.userMessage, 'NFT будет отправлен вручную');
  assert.equal('retry' in out, false);
});

test('передача ещё запрещена → повтор позже, не бесконечно часто', async () => {
  const account = { async transferNft() { throw Object.assign(new Error('NFT_TRANSFER_COOLDOWN 3600'), { errorMessage: 'NFT_TRANSFER_COOLDOWN 3600' }); } };
  const out = await sendNftVia(account, user, 'PlushPepe', 7);
  assert.equal(out.retry, true);
  assert.equal(out.code, 'NFT_TRANSFER_COOLDOWN');
  assert.equal(out.waitSec, 3600);
});

test('Telegram: передача слишком рано → повтор через указанное время', async () => {
  const account = { async transferNft() { throw Object.assign(new Error('STARGIFT_TRANSFER_TOO_EARLY_7200'), { errorMessage: 'STARGIFT_TRANSFER_TOO_EARLY_7200' }); } };
  const out = await sendNftVia(account, user, 'PlushPepe', 7);
  assert.equal(out.retry, true);
  assert.equal(out.waitSec, 7200);
});
