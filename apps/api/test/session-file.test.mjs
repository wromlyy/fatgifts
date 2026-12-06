// Тест импорта .session: node --test apps/api/test/ (после `pnpm --filter @fw/api build`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const initSqlJs = require('sql.js');
const { StringSession } = require('telegram/sessions');
const { parseSessionFile, toStringSession, SessionFileError, PRODUCTION_DCS } = require('../dist/gifts/session-file.js');

async function db(build) {
  const SQL = await initSqlJs();
  const d = new SQL.Database();
  build(d);
  const out = Buffer.from(d.export());
  d.close();
  return out;
}

const telethon = (key, dc = 2, addr = '149.154.167.51', port = 443) =>
  db((d) => {
    d.run('CREATE TABLE version (version integer primary key)');
    d.run('INSERT INTO version VALUES (7)');
    d.run('CREATE TABLE sessions (dc_id integer primary key, server_address text, port integer, auth_key blob, takeout_id integer)');
    d.run('INSERT INTO sessions VALUES (?, ?, ?, ?, NULL)', [dc, addr, port, key]);
    d.run('CREATE TABLE entities (id integer primary key, hash integer not null, username text, phone integer, name text, date integer)');
  });

const pyrogram = (key, { dc = 4, test = 0, bot = 0, userId = 777000123 } = {}) =>
  db((d) => {
    d.run('CREATE TABLE sessions (dc_id INTEGER PRIMARY KEY, api_id INTEGER, test_mode INTEGER, auth_key BLOB, date INTEGER NOT NULL, user_id INTEGER, is_bot INTEGER)');
    d.run('INSERT INTO sessions VALUES (?, 12345, ?, ?, 0, ?, ?)', [dc, test, key, userId, bot]);
    d.run('CREATE TABLE version (number INTEGER PRIMARY KEY)');
  });

async function roundTrip(str) {
  const s = new StringSession(str);
  await s.load();
  return { dc: s.dcId, addr: s.serverAddress, port: s.port, key: Buffer.from(s.authKey.getKey()) };
}

test('Telethon .session → StringSession gramJS', async () => {
  const key = randomBytes(256);
  const parsed = await parseSessionFile(await telethon(key));
  assert.equal(parsed.format, 'telethon');
  const r = await roundTrip(await toStringSession(parsed));
  assert.deepEqual([r.dc, r.addr, r.port], [2, '149.154.167.51', 443]);
  assert.ok(r.key.equals(key));
});

test('Pyrogram .session → адрес DC из таблицы, user_id сохраняется', async () => {
  const key = randomBytes(256);
  const parsed = await parseSessionFile(await pyrogram(key));
  assert.equal(parsed.format, 'pyrogram');
  assert.equal(parsed.userId, '777000123');
  assert.equal(parsed.apiId, 12345);
  const r = await roundTrip(await toStringSession(parsed));
  assert.deepEqual([r.dc, r.addr, r.port], [4, PRODUCTION_DCS[4], 443]);
  assert.ok(r.key.equals(key));
});

test('Отклоняются: не SQLite, бот, тестовые сервера, битый ключ, неавторизованная сессия', async () => {
  await assert.rejects(parseSessionFile(Buffer.from('1BVtsOK8Bu...string-session')), SessionFileError);
  await assert.rejects(parseSessionFile(Buffer.alloc(0)), SessionFileError);
  await assert.rejects(parseSessionFile(await pyrogram(randomBytes(256), { bot: 1 })), /бота/);
  await assert.rejects(parseSessionFile(await pyrogram(randomBytes(256), { test: 1 })), /тестовых/);
  await assert.rejects(parseSessionFile(await telethon(randomBytes(100))), /256 байт/);
  await assert.rejects(parseSessionFile(await telethon(null)), /не была авторизована/);
  await assert.rejects(parseSessionFile(await db((d) => d.run('CREATE TABLE other (x int)'))), /нет таблицы sessions/);
});
