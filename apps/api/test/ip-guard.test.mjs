// Защита от мультиаккаунтов по IP. node --test apps/api/test/ (после сборки api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = fileURLToPath(new URL('.', import.meta.url));
const path = ['../dist/risk/ip-guard.core.js', '../dist/src/risk/ip-guard.core.js'].find((p) => existsSync(here + p));
const { decideIp, isPrivateIp, requestIp } = require(path);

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

test('даже старый режим BAN + banAll только уведомляет при общем IP', () => {
  const a = register('203.0.113.7', 100);
  assert.ok(a.every((x) => x.status === 'ACTIVE'));
  assert.equal(a[3].d.kind, 'FLAG');
  assert.equal(decideIp({ ...cfg, banAll: true }, { ip: '203.0.113.7', isAdmin: false, countOnIp: 100 }).kind, 'FLAG');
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

test('разные клиенты за двумя прокси, поддельные и неполные заголовки', () => {
  const express = require('express');
  const app = express();
  app.set('trust proxy', 2);
  app.set('client ip header', 'x-forwarded-for');
  const req = Object.create(app.request);
  req.socket = { remoteAddress: '10.0.0.1' };
  const read = (xff) => {
    req.headers = { 'x-forwarded-for': xff, 'cf-connecting-ip': '1.1.1.1' };
    return requestIp(req);
  };
  assert.equal(read('9.9.9.9, 203.0.113.4, 198.51.100.5'), '203.0.113.4');
  assert.equal(read('::ffff:203.0.113.6, 198.51.100.5'), '203.0.113.6');
  assert.equal(read('198.51.100.5'), null);
  assert.equal(read('unknown, 198.51.100.5'), null);
  assert.equal(read('10.1.1.1, 198.51.100.5'), null);
  app.set('client ip header', 'x-real-ip');
  req.headers = { 'x-real-ip': '[2001:db8::1]:443' };
  assert.equal(requestIp(req), '2001:db8::1');
  app.set('trust proxy', 0);
  req.socket.remoteAddress = '8.8.8.8';
  assert.equal(requestIp(req), '8.8.8.8');
});
