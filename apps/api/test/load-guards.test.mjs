import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Cached } = require('../dist/common/cached.js');
const { RateLimitGuard } = require('../dist/common/rate-limit.js');
const { KvService } = require('../dist/common/kv.service.js');

test('общий кеш: одно чтение на всех, ошибка не запоминается, сброс работает сразу', async () => {
  let reads = 0;
  const c = new Cached(60_000, async () => { if (++reads === 1) throw Error('busy'); return reads; });
  await assert.rejects(c.get(), /busy/);
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 500 }, () => c.get()))), new Set([2]));
  c.invalidate();
  assert.equal(await c.get(), 3);
});

const guard = () => new RateLimitGuard({ getAllAndOverride: () => ({ limit: 10, windowSec: 3600, bucket: 't' }) }, new KvService());
const ctx = ({ ip, userId }) => {
  const settings = { 'trust proxy': 1, 'client ip header': 'x-forwarded-for' };
  const req = { path: '/api/x', method: 'GET', ip: ip ?? '172.17.0.1', ips: ip ? [ip] : [], userId, headers: {}, header: () => undefined, app: { get: (k) => settings[k] } };
  return { getType: () => 'http', getHandler() {}, getClass() {}, switchToHttp: () => ({ getRequest: () => req }) };
};
async function allowed(g, make, n) {
  let ok = 0;
  for (let i = 0; i < n; i++) ok += await g.canActivate(ctx(make(i))).then(() => 1, () => 0);
  return ok;
}

test('лимит: сотни игроков за одним IP или за прокси без IP не мешают друг другу', async () => {
  assert.equal(await allowed(guard(), (i) => ({ ip: '91.1.1.1', userId: `u${i % 100}` }), 400), 400);
  assert.equal(await allowed(guard(), (i) => ({ userId: `u${i}` }), 2000), 2000);
});

test('лимит: один игрок и анонимный поток с одного IP по-прежнему ограничены', async () => {
  assert.equal(await allowed(guard(), () => ({ ip: '91.1.1.1', userId: 'u' }), 50), 10);
  assert.equal(await allowed(guard(), () => ({ ip: '91.1.1.1' }), 200), 50);
  assert.equal(await allowed(guard(), () => ({}), 2000), 500);
});
