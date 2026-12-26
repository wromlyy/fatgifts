// Бот должен отвечать, даже если Telegram недоступен при старте или не может доставить webhook.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'test-webhook-secret-0123456789';
const root = mkdtempSync(join(tmpdir(), 'fw-bot-'));
const baseEnv = {
  ...process.env, NODE_ENV: 'development', BOT_TOKEN: '1:TEST', WEBAPP_URL: 'https://app.example.test', WEBHOOK_SECRET: SECRET,
  JWT_SECRET: 'bot-updates-test-secret-0123456789abcdef', ADMIN_IDS: '111111,222222', LOG_LEVEL: 'info', BOT_CHECK_MS: '300', PRISMA_HIDE_UPDATE_MESSAGE: '1',
};
const template = join(root, 'template.db');
{
  const env = { ...baseEnv, DATA_DIR: root, DATABASE_URL: `file:${template}` };
  execFileSync(join(apiDir, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: apiDir, env, stdio: 'pipe' });
  execFileSync('node', ['dist/seed/seed.js'], { cwd: apiDir, env, stdio: 'pipe' });
}
after(() => rmSync(root, { recursive: true, force: true }));

const until = async (what, fn, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`не дождались: ${what}`);
};
const start = (id, uid = 500) => ({ update_id: id, message: { message_id: id, date: 1, chat: { id: uid, type: 'private', first_name: 'P' }, from: { id: uid, is_bot: false, first_name: 'P' }, text: '/start', entities: [{ type: 'bot_command', offset: 0, length: 6 }] } });

/** Приложение + локальный Bot API. reply(method, body) переопределяет ответ: объект, 'drop' (обрыв) или undefined. */
async function run(name, port, extraEnv, reply = () => undefined) {
  const calls = [];
  const tg = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c)).on('end', async () => {
      const method = req.url.split('/').pop();
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* multipart */ }
      const custom = await reply(method, body, calls);
      calls.push({ method, body });
      if (custom === 'drop') return req.socket.destroy();
      const results = { getMe: { id: 1, is_bot: true, first_name: 'B', username: 'test_bot' }, getUpdates: [], getWebhookInfo: { url: '', pending_update_count: 0 }, sendMessage: { message_id: 1 }, sendPhoto: { message_id: 1 } };
      const out = custom ?? { ok: true, result: results[method] ?? true };
      if (!res.destroyed) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    });
  });
  await new Promise((r) => tg.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(root, `${name}-`));
  cpSync(template, join(dir, 'app.db'));
  const env = { ...baseEnv, ...extraEnv, PORT: String(port), DATA_DIR: dir, DATABASE_URL: `file:${join(dir, 'app.db')}`, FAKE_TG_ROOT: `http://127.0.0.1:${tg.address().port}` };
  const app = spawn('node', ['--require', join(apiDir, 'test/fixtures/telegram-api-root.cjs'), 'dist/main.js'], { cwd: apiDir, env });
  let log = '';
  app.stdout.on('data', (d) => (log += d));
  app.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  return {
    calls,
    count: (m) => calls.filter((c) => c.method === m).length,
    log: () => log,
    health: () => fetch(`${base}/health`).then((r) => r.json(), () => null),
    post: (update) => fetch(`${base}/bot/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': SECRET }, body: JSON.stringify(update) }).then((r) => r.status, () => 0),
    async stop() {
      const gone = new Promise((r) => app.once('exit', r));
      app.kill('SIGKILL');
      await gone;
      tg.closeAllConnections();
      tg.close();
    },
  };
}

describe('доставка апдейтов', { concurrency: true }, () => {
  it('Telegram недоступен при старте: сервер поднимается, апдейты не теряются, бот оживает сам', async () => {
    let online = false;
    const s = await run('offline', 4101, {}, () => (online ? undefined : 'drop'));
    try {
      await until('HTTP-сервер без Telegram', s.health);
      assert.equal(await s.post(start(1)), 503, 'не готов — Telegram должен повторить апдейт, а не потерять его');
      online = true;
      await until('setWebhook', () => s.count('setWebhook'));
      assert.equal(await s.post(start(1)), 200);
      await until('капча после /start', () => s.count('sendPhoto'));
    } finally {
      await s.stop();
    }
  });

  it('setWebhook не прошёл с первого раза — повторяется; команды админа не мешают', async () => {
    let tries = 0;
    const s = await run('retry', 4102, {}, (m, b) => {
      if (m === 'setWebhook' && ++tries < 3) return { ok: false, error_code: 502, description: 'Bad Gateway' };
      if (m === 'setMyCommands' && b.scope?.chat_id == 111111) return { ok: false, error_code: 400, description: 'Bad Request: chat not found' };
      if (m === 'getWebhookInfo') return { ok: true, result: { url: 'https://app.example.test/bot/webhook', pending_update_count: 0 } };
    });
    try {
      await until('команды второго админа', () => s.calls.some((c) => c.method === 'setMyCommands' && c.body.scope?.chat_id == 222222));
      await until('третий setWebhook', () => tries === 3);
      await until('режим webhook', async () => (await s.health())?.bot.updates === 'webhook');
      assert.ok(!/setWebhook failed.*chat not found/.test(s.log()));
    } finally {
      await s.stop();
    }
  });

  it('webhook снят снаружи — ставится заново', async () => {
    const s = await run('lost', 4103, {});
    try {
      await until('повторный setWebhook', () => s.count('setWebhook') >= 2);
    } finally {
      await s.stop();
    }
  });

  it('Telegram не может достучаться до домена — бот сам забирает апдейты и отвечает на команду и кнопку', async () => {
    let polls = 0;
    let errorDate = 1000;
    const button = { update_id: 11, callback_query: { id: 'q', chat_instance: 'c', data: 'cap:1', from: { id: 501, is_bot: false, first_name: 'P' }, message: { message_id: 1, date: 1, chat: { id: 501, type: 'private' } } } };
    const s = await run('blocked', 4104, {}, async (m, b) => {
      if (m === 'getWebhookInfo') return { ok: true, result: { url: 'https://app.example.test/bot/webhook', pending_update_count: 2, last_error_date: errorDate++, last_error_message: 'Connection timed out' } };
      if (m !== 'getUpdates') return undefined;
      polls++;
      if (polls === 1) return { ok: false, error_code: 409, description: 'Conflict: terminated by other getUpdates request' };
      if (!b.offset) return { ok: true, result: [start(10), button] };
      await new Promise((r) => setTimeout(r, 200));
    });
    try {
      await until('капча через getUpdates', () => s.count('sendPhoto'));
      await until('ответ на кнопку', () => s.count('answerCallbackQuery'));
      await until('подтверждение апдейтов', () => s.calls.some((c) => c.method === 'getUpdates' && c.body.offset === 12));
      assert.ok(s.count('deleteWebhook') >= 1);
      assert.equal(s.calls.find((c) => c.method === 'deleteWebhook').body.drop_pending_updates, false);
      assert.equal((await s.health()).bot.updates, 'polling');
      assert.equal(s.count('sendPhoto'), 1, 'один /start — одна капча');
    } finally {
      await s.stop();
    }
  });
});
