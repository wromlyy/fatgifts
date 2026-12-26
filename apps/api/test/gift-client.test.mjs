import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { _updateLoop } = require('telegram/client/updates');
const { closeClient, withTimeout } = require('../dist/gifts/gift-account.service.js');

test('закрытый клиент останавливает фоновый цикл — в логах нет вечных TIMEOUT', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = new TelegramClient(new StringSession(''), 1, 'x', {});
  client.setLogLevel('none');
  let pings = 0;
  client._sender = { send: async () => void pings++, disconnect: async () => {}, isReconnecting: false };
  client._lastRequest = Date.now();
  let ended = false;
  const loop = _updateLoop(client).then(() => (ended = true));
  const tick = async (ms) => { t.mock.timers.tick(ms); for (let i = 0; i < 20; i++) await Promise.resolve(); };
  await tick(9000);
  assert.equal(pings, 1);
  await client.disconnect();
  await tick(9000);
  assert.ok(pings >= 2, 'после одного disconnect() цикл продолжает пинговать');
  await closeClient(client);
  const before = pings;
  await tick(9000);
  await loop;
  assert.ok(ended);
  assert.equal(pings, before);
});

test('зависший запрос к Telegram прерывается по времени', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 20), /TIMEOUT/);
  assert.equal(await withTimeout(Promise.resolve(5), 1000), 5);
});
