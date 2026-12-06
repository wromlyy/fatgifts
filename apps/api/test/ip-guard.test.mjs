// Защита от мультиаккаунтов по IP. node --test apps/api/test/ (после сборки api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = fileURLToPath(new URL('.', import.meta.url));
const path = ['../dist/risk/ip-guard.core.js', '../dist/src/risk/ip-guard.core.js'].find((p) => existsSync(here + p));
const { decideIp, isPrivateIp, clientIp } = require(path);

const cfg = { enabled: true, maxAccountsPerIp: 3, windowHours: 24, action: 'BAN', banAll: false, whitelist: [] };

/** Имитация регистраций: аккаунты с одного IP по очереди, как считает сервис. */
function register(ip, n, { admins = [] } = {}) {
  const accounts = [];
  for (let i = 1; i <= n; i++) {
    const isAdmin = admins.includes(i);
    const d = decideIp(cfg, { ip, isAdmin, countOnIp: i });
    accounts.push({ i, status: d.kind === 'BAN' ? 'BANNED' : 'ACTIVE', reason: d.kind === 'BAN' ? 'multiaccount_ip' : null, d });
  }
  return accounts;
}

test('4 регистрации с одного IP при лимите 3 — четвёртый в бане с причиной multiaccount_ip', () => {
  const a = register('203.0.113.7', 4);
  assert.deepEqual(a.slice(0, 3).map((x) => x.status), ['ACTIVE', 'ACTIVE', 'ACTIVE']);
  assert.equal(a[3].status, 'BANNED');
  assert.equal(a[3].reason, 'multiaccount_ip');
});

test('админ не банится даже сверх лимита', () => {
  const a = register('203.0.113.7', 4, { admins: [4] });
  assert.equal(a[3].status, 'ACTIVE');
  assert.equal(a[3].d.reason, 'admin');
});

test('приватные IP (127.0.0.1, 10.x, 192.168.x) не учитываются', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.5', '172.20.0.1', '::1', '::ffff:127.0.0.1', '', null]) {
    assert.equal(isPrivateIp(ip), true, String(ip));
    assert.equal(register(ip, 10)[9].status, 'ACTIVE', String(ip));
  }
  assert.equal(isPrivateIp('8.8.8.8'), false);
});

test('whitelist и режим FLAG', () => {
  assert.equal(decideIp({ ...cfg, whitelist: ['203.0.113.7'] }, { ip: '203.0.113.7', isAdmin: false, countOnIp: 9 }).kind, 'SKIP');
  assert.equal(decideIp({ ...cfg, action: 'FLAG' }, { ip: '203.0.113.7', isAdmin: false, countOnIp: 4 }).kind, 'FLAG');
  assert.equal(decideIp({ ...cfg, enabled: false }, { ip: '203.0.113.7', isAdmin: false, countOnIp: 9 }).kind, 'SKIP');
});

test('за туннелем IP берётся из X-Forwarded-For', () => {
  assert.equal(clientIp('127.0.0.1', '198.51.100.4, 10.0.0.1'), '198.51.100.4');
  assert.equal(clientIp('::ffff:203.0.113.9', undefined), '203.0.113.9');
  assert.equal(clientIp('127.0.0.1', undefined), '127.0.0.1');
});
