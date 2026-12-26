#!/usr/bin/env node
/**
 * Нагрузочный тест собранного API на временной базе (боевую не трогает, в Telegram ничего не шлёт):
 *   pnpm build && node apps/api/scripts/load-test.mjs
 * USERS=600 одновременных игроков, SECONDS=40, BASE=20000 игроков в базе, STARTS=300 нажатий /start,
 * CPUS=0 — ядро для сервера (taskset), SHARED_IP=1 — все игроки за одним прокси без IP клиента.
 */
import { spawn, execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const num = (k, d) => Number(process.env[k] ?? d);
const USERS = num('USERS', 600);
const SECONDS = num('SECONDS', 40);
const BASE = Math.max(USERS, num('BASE', 20_000));
const STARTS = num('STARTS', 300);
const PORT = num('PORT', 3998);
const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(join(tmpdir(), 'fw-load-'));
const BOT_TOKEN = '123456:LOAD_TEST';
const SECRET = 'load-test-webhook-secret';
const env = {
  ...process.env, NODE_ENV: 'development', PORT: String(PORT), DATA_DIR: dataDir, DATABASE_URL: `file:${join(dataDir, 'app.db')}`,
  BOT_TOKEN, WEBHOOK_SECRET: SECRET, JWT_SECRET: 'load-test-jwt-secret-0123456789abcdef', ADMIN_IDS: '111111', WEBHOOK_AUTO_SET: 'false',
  LOG_LEVEL: 'warn', PRISMA_HIDE_UPDATE_MESSAGE: '1', WEBAPP_URL: 'https://load.test',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const agent = new http.Agent({ keepAlive: true, maxSockets: 2000 });
const stats = new Map();
const problems = new Map();

function request(label, method, path, { body, headers = {} } = {}) {
  const t = performance.now();
  return new Promise((resolve) => {
    const done = (status, text) => {
      const s = stats.get(label) ?? stats.set(label, []).get(label);
      s.push(performance.now() - t);
      let json = null;
      try { json = JSON.parse(text); } catch { /* не json */ }
      if (status === 0 || status === 429 || status >= 500) {
        const k = `${label} ${status} ${json?.code ?? text.slice(0, 80)}`;
        problems.set(k, (problems.get(k) ?? 0) + 1);
      }
      resolve({ status, json });
    };
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path, agent, timeout: 30_000, headers: { 'accept-encoding': 'gzip, br', ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => done(res.statusCode, Buffer.concat(parts).toString()));
      res.on('error', (e) => done(0, e.message));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => done(0, e.message));
    req.end(data);
  });
}

function initData(user) {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) });
  const text = [...p].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  p.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest()).update(text).digest('hex'));
  return p.toString();
}
const ipOf = (i) => `91.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
const proxied = (i) => (process.env.SHARED_IP ? {} : { 'x-forwarded-for': ipOf(i) });

async function fill() {
  const { PrismaClient } = createRequire(import.meta.url)('@prisma/client');
  const db = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  const now = Date.now();
  const at = (i) => new Date(now - 86_400_000 * 3 - i * 1000);
  const users = Array.from({ length: BASE }, (_, i) => ({ id: `load${i}`, telegramId: String(2_000_000_000 + i), username: `user${i}`, firstName: `U${i}`, refCode: `ref${i}`, photoUrl: 'https://t.me/i/u.jpg', totalSpins: i % 40, spinsBalance: 1000, coins: 100_000, captchaPassedAt: at(i), captchaRequired: false, createdAt: at(i), registrationIp: ipOf(i), referrerId: null }));
  const prizes = await db.prize.findMany();
  for (let i = 0; i < BASE; i += 1000) {
    await db.user.createMany({ data: users.slice(i, i + 1000) });
    await db.spin.createMany({ data: users.slice(i, i + 1000).flatMap((u, n) => [0, 1, 2].map((k) => ({ userId: u.id, prizeId: prizes[(n + k) % prizes.length].id, source: 'FREE', chancePpm: 1, roll: 1, idempotencyKey: `${u.id}:${k}`, createdAt: u.createdAt }))) });
  }
  // Капча в тесте не решается — отключаем её частые триггеры, чтобы крутки доходили до базы.
  const captcha = JSON.stringify({ everyNthSpin: 0, fastSpinsCount: 100_000 });
  await db.setting.upsert({ where: { key: 'settings.captcha' }, create: { key: 'settings.captcha', value: captcha }, update: { value: captcha } });
  await db.requiredChannel.create({ data: { chatId: '@load_channel', title: 'Load' } });
  await db.$disconnect();
}

let running = true;
let stop;
const stopped = new Promise((r) => (stop = r));
/** Пауза игрока: конец теста её прерывает. */
const pause = (ms) => Promise.race([sleep(ms), stopped]);
async function player(i) {
  await sleep(Math.random() * 15_000); // реклама вышла: все заходят за 15 секунд
  const ip = proxied(i);
  await request('статика: html', 'GET', '/', { headers: ip });
  await request('статика: js', 'GET', script, { headers: ip });
  const user = { id: 2_000_000_000 + i, first_name: `U${i}`, username: `user${i}`, photo_url: 'https://t.me/i/u.jpg' };
  const auth = await request('вход', 'POST', '/api/auth/telegram', { headers: ip, body: { initData: initData(user), device: { canvas: `c${i}`, screen: '390x844', platform: 'iOS' } } });
  if (!auth.json?.token) return;
  const headers = { ...ip, authorization: `Bearer ${auth.json.token}`, 'x-device-id': auth.json.deviceHash };
  const get = (label, path) => request(label, 'GET', `/api${path}`, { headers });
  const post = (label, path, body) => request(label, 'POST', `/api${path}`, { headers, body });
  const stream = http.get({ host: '127.0.0.1', port: PORT, path: '/api/feed/stream', headers: ip, agent: false }, (r) => r.resume());
  stream.on('error', () => undefined);
  const every = async (ms, fn) => {
    await pause(Math.random() * ms);
    while (running) {
      const t = Date.now();
      await fn();
      await pause(Math.max(50, ms - (Date.now() - t)));
    }
  };
  await Promise.all([get('колесо', '/wheel'), get('розыгрыши', '/giveaways'), get('задания', '/tasks'), get('лента', '/feed')]);
  const jobs = [every(20_000, () => get('профиль (me)', '/auth/me')), every(30_000, () => get('инвентарь', '/inventory'))];
  if (i % 5 === 0) {
    jobs.push(every(1100, () => get('арена', '/arena')));
    if (i % 25 === 0) jobs.push(every(15_000, async () => {
      const a = (await get('арена', '/arena')).json;
      if (a) await post('арена: ставка', '/arena/bet', { id: a.id, key: `bet-${i}-${Date.now()}`, amount: 10, fee: a.fee });
    }));
  } else if (i % 5 === 1) {
    jobs.push(every(6000, async () => {
      const s = (await get('дорога', '/road')).json;
      if (!s) return;
      const g = (await post('дорога: ход', '/road/start', { key: `road-${i}-${Date.now()}`, level: 'easy', amount: s.minBet, mults: s.mults.easy ?? Object.values(s.mults)[0] })).json?.game;
      if (g) await post('дорога: ход', '/road/step', { key: `step-${i}-${Date.now()}`, id: g.id, step: 1 });
      if (g) await post('дорога: ход', '/road/cash', { key: `cash-${i}-${Date.now()}`, id: g.id });
    }));
  } else {
    jobs.push(every(8000, async () => {
      const r = await post('крутка', '/spin', { key: `spin-${i}-${Date.now()}` });
      if (r.status !== 201) problems.set(`крутка ${r.status} ${r.json?.code}`, (problems.get(`крутка ${r.status} ${r.json?.code}`) ?? 0) + 1);
    }));
  }
  await Promise.all(jobs);
  stream.destroy();
}

/** Новые люди жмут /start в боте: регистрация + картинка с капчей. */
async function starts() {
  await Promise.all(Array.from({ length: STARTS }, async (_, i) => {
    await sleep(Math.random() * 15_000);
    const from = { id: 3_000_000_000 + i, is_bot: false, first_name: `N${i}` };
    await request('бот: /start', 'POST', '/bot/webhook', { headers: { 'x-telegram-bot-api-secret-token': SECRET }, body: { update_id: i, message: { message_id: i, date: 1, chat: { id: from.id, type: 'private' }, from, text: '/start', entities: [{ type: 'bot_command', offset: 0, length: 6 }] } } });
  }));
}

let server;
let script = '/';
let log = '';
try {
  execFileSync(join(apiDir, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: apiDir, env, stdio: 'pipe' });
  execFileSync('node', ['dist/seed/seed.js'], { cwd: apiDir, env, stdio: 'pipe' });
  await fill();
  const node = ['--require', join(apiDir, 'scripts/telegram-stub.cjs'), 'dist/main.js'];
  const cpus = process.env.CPUS;
  server = cpus ? spawn('taskset', ['-c', cpus, 'node', ...node], { cwd: apiDir, env }) : spawn('node', node, { cwd: apiDir, env });
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/health`).then((r) => r.ok, () => false)) break;
    await sleep(500);
  }
  script = /src="\.?(\/assets\/[^"]+)"/.exec(await (await fetch(`http://127.0.0.1:${PORT}/`)).text())?.[1] ?? '/';

  let memory = 0;
  const proc = () => readFileSync(`/proc/${server.pid}/stat`, 'utf8').split(' ');
  const cpu = () => (Number(proc()[13]) + Number(proc()[14])) / 100;
  const watch = setInterval(() => { try { memory = Math.max(memory, Number(proc()[23]) * 4096); } catch { /* не Linux */ } }, 1000);
  const [cpu0, t0] = [cpu(), Date.now()];
  setTimeout(() => { running = false; stop(); }, SECONDS * 1000);
  await Promise.all([starts(), ...Array.from({ length: USERS }, (_, i) => player(i))]);
  clearInterval(watch);
  const seconds = (Date.now() - t0) / 1000;

  const q = (a, p) => Math.round(a[Math.min(a.length - 1, Math.floor(a.length * p))]);
  let total = 0;
  console.log('запрос'.padEnd(18), 'шт'.padStart(7), 'p50 мс'.padStart(8), 'p95 мс'.padStart(8), 'макс мс'.padStart(8));
  for (const [k, a] of [...stats].sort()) {
    a.sort((x, y) => x - y);
    total += a.length;
    console.log(k.padEnd(18), String(a.length).padStart(7), String(q(a, 0.5)).padStart(8), String(q(a, 0.95)).padStart(8), String(q(a, 1)).padStart(8));
  }
  console.log(`\n${USERS} игроков, ${seconds.toFixed(0)} с, ${(total / seconds).toFixed(0)} запросов/с, процессор ${(((cpu() - cpu0) / seconds) * 100).toFixed(0)}% ядра, память до ${(memory / 1048576).toFixed(0)} МБ`);
  console.log(problems.size ? 'Ошибки:' : 'Ошибок нет');
  for (const [k, n] of [...problems].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${n} × ${k}`);
  if (problems.size) process.exitCode = 1;
  if (process.env.SHOW_LOG) console.log(log.slice(-6000));
} finally {
  server?.kill('SIGKILL');
  agent.destroy();
  rmSync(dataDir, { recursive: true, force: true });
}
