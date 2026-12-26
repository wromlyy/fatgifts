#!/usr/bin/env node
/**
 * Smoke-тест собранного API на временной SQLite-базе:
 *   pnpm --filter @fw/api build && node apps/api/scripts/smoke.mjs
 * Шаги: migrate deploy → seed (дважды, проверка идемпотентности) → запуск сервера →
 * /health → вход по подписанному initData → капча → прокрут → копилка → лента → админ-логин.
 * Внешние сервисы не нужны: Telegram-вызовы падают и логируются, сервер продолжает работу.
 */
import { spawn, execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = mkdtempSync(join(tmpdir(), 'fw-smoke-'));
const PORT = 3999;
const BOT_TOKEN = '123456:TEST_TOKEN_FOR_SMOKE';
const env = {
  ...process.env,
  NODE_ENV: 'development',
  PORT: String(PORT),
  DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'app.db')}`,
  BOT_TOKEN,
  JWT_SECRET: 'smoke-test-jwt-secret-0123456789abcdef',
  ADMIN_IDS: '111111',
  WEBHOOK_AUTO_SET: 'false',
  LOG_LEVEL: 'warn',
  PRISMA_HIDE_UPDATE_MESSAGE: '1',
};

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
};

function initData(user) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAE', user: JSON.stringify(user) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  params.set('hash', createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

const base = `http://127.0.0.1:${PORT}`;
async function call(method, path, body, token, extraHeaders = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* not json */
  }
  return { status: res.status, json };
}

const prisma = (args) => execFileSync(join(apiDir, 'node_modules/.bin/prisma'), args, { cwd: apiDir, env, stdio: 'pipe' }).toString();

let server;
try {
  prisma(['migrate', 'deploy']);
  check('prisma migrate deploy', true);
  execFileSync('node', ['dist/seed/seed.js'], { cwd: apiDir, env, stdio: 'pipe' });
  execFileSync('node', ['dist/seed/seed.js'], { cwd: apiDir, env, stdio: 'pipe' });
  check('seed (2 раза, идемпотентно)', true);

  server = spawn('node', ['dist/main.js'], { cwd: apiDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${base}/health`)).ok) break;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  const health = await call('GET', '/health');
  check('/health 200', health.status === 200, JSON.stringify(health.json?.checks));

  const bad = await call('POST', '/api/auth/telegram', { initData: 'auth_date=1&hash=' + '0'.repeat(64) + '&user=%7B%7D' });
  check('поддельный initData отклонён (401)', bad.status === 401, String(bad.status));

  const tgUser = { id: 555000111, first_name: 'Smoke', username: 'smoke_tester', language_code: 'ru' };
  const device = { canvas: 'c1', webgl: 'w1', audio: 'a1', screen: '390x844', timezone: 'Europe/Moscow', language: 'ru', userAgent: 'smoke', platform: 'iOS' };
  const auth = await call('POST', '/api/auth/telegram', { initData: initData(tgUser), device });
  check('вход по подписанному initData', auth.status === 201 && Boolean(auth.json?.token), String(auth.status));
  const token = auth.json?.token;
  const dev = { 'x-device-id': auth.json?.deviceHash ?? '' };
  check('новый игрок требует капчу', auth.json?.me?.captchaRequired === true);
  check('шанс = база 0.3% (3000 ppm) + усиление', auth.json?.me?.chance?.basePpm === 3000, JSON.stringify(auth.json?.me?.chance));

  const blocked = await call('POST', '/api/spin', { key: 'smoke-key-0001' }, token, dev);
  check('прокрут без капчи запрещён', blocked.status === 403 && blocked.json?.code === 'CAPTCHA_REQUIRED', blocked.json?.code);

  const wheel = await call('GET', '/api/wheel', undefined, token, dev);
  check('колесо без капчи закрыто', wheel.status === 403);

  // Проходим капчу через БД-хелпер: в smoke-тесте ответ неизвестен, поэтому помечаем капчу пройденной напрямую.
  execFileSync('node', ['-e', `const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.user.update({where:{telegramId:'555000111'},data:{captchaPassedAt:new Date(),captchaRequired:false}}).then(()=>p.$disconnect())`], { cwd: apiDir, env, stdio: 'pipe' });

  const ch = await call('POST', '/api/captcha/challenge', {}, token, dev);
  check('выдача капчи Mini App', ch.status === 201 && Boolean(ch.json?.token) && Boolean(ch.json?.image), ch.json?.kind);
  const wrong = await call('POST', '/api/captcha/verify', { token: ch.json?.token, answer: 'XXXXX' }, token, dev);
  check('неверный/слишком быстрый ответ капчи отклонён', wrong.json?.ok === false, wrong.json?.reason);

  const wheel2 = await call('GET', '/api/wheel', undefined, token, dev);
  check('колесо: сектора', wheel2.status === 200 && wheel2.json?.sectors?.length === 11, String(wheel2.json?.sectors?.length));
  check('колесо: пакеты Stars', wheel2.json?.packages?.length === 4);

  const spin = await call('POST', '/api/spin', { key: 'smoke-key-0002' }, token, dev);
  check('бесплатный прокрут', spin.status === 201 && Boolean(spin.json?.sectorId), `${spin.status} ${spin.json?.prize?.name ?? spin.json?.code}`);
  const replay = await call('POST', '/api/spin', { key: 'smoke-key-0002' }, token, dev);
  check('идемпотентность прокрута (тот же результат)', replay.json?.spinId === spin.json?.spinId);
  const second = await call('POST', '/api/spin', { key: 'smoke-key-0003' }, token, dev);
  check('второй прокрут без баланса → NO_SPINS', second.json?.code === 'NO_SPINS', second.json?.code);

  const inv = await call('GET', '/api/inventory', undefined, token, dev);
  check('копилка', inv.status === 200 && Array.isArray(inv.json?.catalog) && inv.json.catalog.length === 11, String(inv.json?.catalog?.length));
  // Защита от дублей подарков: покупка с одним ключом не создаёт второй предмет.
  execFileSync('node', ['-e', `const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.user.update({where:{telegramId:'555000111'},data:{coins:500}}).then(()=>p.$disconnect())`], { cwd: apiDir, env, stdio: 'pipe' });
  const invBefore = await call('GET', '/api/inventory', undefined, token, dev);
  const bearId = invBefore.json?.catalog?.find((p) => p.slug === 'bear')?.id;
  const buy1 = await call('POST', '/api/inventory/buy', { prizeId: bearId, key: 'smoke-buy-0001' }, token, dev);
  const buy2 = await call('POST', '/api/inventory/buy', { prizeId: bearId, key: 'smoke-buy-0001' }, token, dev);
  check('покупка подарка идемпотентна (нет дубля)', buy1.json?.itemId && buy1.json.itemId === buy2.json?.itemId && buy2.json?.duplicate === true, `${buy1.json?.itemId} / ${buy2.json?.itemId}`);
  const invAfter = await call('GET', '/api/inventory', undefined, token, dev);
  const bears = (invAfter.json?.items ?? []).filter((i) => i.prize.slug === 'bear').length;
  const spentOnce = invAfter.json?.coins === 485;
  check('в инвентаре ровно один подарок, списание однократное', bears === 1 && spentOnce, `подарков ${bears}, баланс ${invAfter.json?.coins}`);
  const theme = await call('GET', '/api/theme');
  check('публичная тема оформления', theme.status === 200 && theme.json?.accent === '#4EA4FF', JSON.stringify(theme.json?.accent));

  // Фон с премиум-эмодзи и вход в админку из Mini App
  const decor = await call('GET', '/api/decor');
  check('фон: эмодзи по умолчанию', decor.status === 200 && decor.json?.items?.[0]?.id === '5400365459923049246', JSON.stringify(decor.json?.items));
  const emojiNoBot = await fetch(`${base}/api/decor/emoji/5400365459923049246`);
  check('картинка эмодзи без бота → 404 (клиент берёт запасную)', emojiNoBot.status === 404, String(emojiNoBot.status));
  const emojiForeign = await fetch(`${base}/api/decor/emoji/1234567890123`);
  check('чужой ID эмодзи не проксируется', emojiForeign.status === 404, String(emojiForeign.status));
  check('обычный игрок — не админ', auth.json?.me?.isAdmin === false);
  const tgCheck = await call('POST', '/api/admin/auth/telegram/check', { initData: initData(tgUser) });
  check('Mini App админки: обычный игрок не админ', tgCheck.status === 201 && tgCheck.json?.admin === false, JSON.stringify(tgCheck.json));
  const tgAdmin = await call('POST', '/api/admin/auth/telegram/check', { initData: initData({ id: 111111, first_name: 'Owner' }) });
  check('Mini App админки: админ из белого списка распознан', tgAdmin.json?.admin === true, JSON.stringify(tgAdmin.json));
  const tgFake = await call('POST', '/api/admin/auth/telegram', { initData: 'auth_date=1&hash=' + '0'.repeat(64) + '&user=%7B%22id%22%3A111111%7D', password: 'x' });
  check('Mini App админки: поддельная подпись → 401', tgFake.status === 401, String(tgFake.status));

  const refs = await call('GET', '/api/referrals', undefined, token, dev);
  check('рефералы', refs.status === 200 && refs.json?.refLink?.includes('startapp=ref_'));
  const tasks = await call('GET', '/api/tasks', undefined, token, dev);
  check('задания', tasks.status === 200 && tasks.json?.length === 4);
  const prof = await call('GET', '/api/profile', undefined, token, dev);
  check('профиль', prof.status === 200 && prof.json?.me?.totalSpins === 1);
  const feed = await call('GET', '/api/feed');
  check('лента (публичная)', feed.status === 200 && Array.isArray(feed.json));

  const admStranger = await call('POST', '/api/admin/auth/login', { telegramId: '999999' });
  check('админ: чужой ID — тот же ответ, код не отправляется', admStranger.json?.step === 'code', JSON.stringify(admStranger.json));
  const tgLogin = await call('POST', '/api/admin/auth/telegram', { initData: initData({ id: 111111, first_name: 'Owner' }) });
  check('админ: вход из Telegram без пароля', tgLogin.status === 201 && Boolean(tgLogin.json?.token), String(tgLogin.status));
  const at = tgLogin.json?.token;
  const claims = at ? JSON.parse(Buffer.from(at.split('.')[1], 'base64url').toString()) : {};
  check('админ: сессия 30 дней (повторно подтверждать не нужно)', claims.exp - claims.iat === 30 * 86400, String(claims.exp - claims.iat));
  const meAdm = await call('GET', '/api/admin/auth/me', undefined, at);
  check('админ: сохранённый токен открывает админку', meAdm.status === 200 && meAdm.json?.telegramId === '111111');
  const tgStranger = await call('POST', '/api/admin/auth/telegram', { initData: initData(tgUser) });
  check('админ: игрок вне белого списка → 401', tgStranger.status === 401);
  const grantNo = await call('POST', '/api/admin/users/grant', { target: 'ALL', coins: 5, reason: 'test' }, at);
  check('начисление всем без подтверждения → 403', grantNo.status === 403);
  const grant = await call('POST', '/api/admin/users/grant', { target: 'ALL', coins: 5, reason: 'test' }, at, { 'x-admin-confirm': 'yes' });
  check('начисление всем', grant.status === 201 && grant.json?.updated >= 1, JSON.stringify(grant.json));
  // Кепки: колесо без звёзд, обмен N кепок на Мишку
  const wheelNow = await call('GET', '/api/wheel', undefined, token, dev);
  const types = (wheelNow.json?.sectors ?? []).map((s) => s.prize.type);
  check('колесо: кепки вместо звёзд', types.includes('CAPS') && !types.includes('COINS'), types.join(','));
  const capsNo = await call('POST', '/api/caps/claim', { key: 'caps-key-0001' }, token, dev);
  check('кепки: без 4 кепок подарок не выдаётся', capsNo.status === 403, String(capsNo.status));
  const meCaps = await call('GET', '/api/auth/me', undefined, token, dev);
  const capsGrant = await call('POST', '/api/admin/users/grant', { target: 'SELECTED', ids: [meCaps.json?.id], caps: 4, reason: 'test' }, at, { 'x-admin-confirm': 'yes' });
  check('кепки: начисление из админки', capsGrant.json?.updated === 1, JSON.stringify(capsGrant.json));
  const capsYes = await call('POST', '/api/caps/claim', { key: 'caps-key-0002' }, token, dev);
  check('кепки: 4 кепки → Мишка в инвентаре', capsYes.status === 201 && capsYes.json?.prize?.slug === 'bear' && capsYes.json?.me?.caps?.count === meCaps.json?.caps?.count, JSON.stringify(capsYes.json)?.slice(0, 160));
  const capsDup = await call('POST', '/api/caps/claim', { key: 'caps-key-0002' }, token, dev);
  check('кепки: повтор с тем же ключом без второго подарка', capsDup.json?.duplicate === true);
  const shop = await call('GET', '/api/inventory', undefined, token, dev);
  const bear = shop.json?.catalog?.find((p) => p.slug === 'bear');
  check('магазин: реальная цена в Stars', bear?.priceStars === 15, JSON.stringify(bear));
  const ticket = await call('POST', '/api/support', { subject: 'Не пришёл подарок', message: 'Подскажите, пожалуйста' }, token, dev);
  check('поддержка: обращение создано (админам уходит уведомление)', ticket.status === 201, String(ticket.status));
  const badCaps = await call('PUT', '/api/admin/settings/caps', { rewardPrizeSlug: 'nope' }, at);
  check('настройки кепок: неизвестный подарок отклонён', badCaps.status === 400, String(badCaps.status));

  const giftInfo = await call('GET', '/api/admin/gift', undefined, at);
  check('подарочный аккаунт: без API ID — не настроен, вход доступен', giftInfo.status === 200 && giftInfo.json?.configured === false && giftInfo.json?.credsSource === null, JSON.stringify({ c: giftInfo.json?.configured, s: giftInfo.json?.credsSource }));
  const giftBadHash = await call('POST', '/api/admin/gift/login/start', { phone: '+79991234567', apiId: 123456, apiHash: 'short' }, at, { 'x-admin-confirm': 'yes' });
  check('подарочный аккаунт: неверный API hash отклонён', giftBadHash.status === 400 && /32 символа/.test(JSON.stringify(giftBadHash.json?.details ?? '')), JSON.stringify(giftBadHash.json)?.slice(0, 160));
  const giftHalf = await call('POST', '/api/admin/gift/login/start', { phone: '+79991234567', apiId: 123456 }, at, { 'x-admin-confirm': 'yes' });
  check('подарочный аккаунт: API ID без hash отклонён', giftHalf.status === 400, String(giftHalf.status));
  const giftNoCreds = await call('POST', '/api/admin/gift/login/start', { phone: '+79991234567' }, at, { 'x-admin-confirm': 'yes' });
  check('подарочный аккаунт: без API ID — понятная ошибка (400, не 500)', giftNoCreds.status === 400 && /API ID/.test(giftNoCreds.json?.message ?? ''), JSON.stringify(giftNoCreds.json)?.slice(0, 160));
  const giftCodeNoStart = await call('POST', '/api/admin/gift/login/code', { code: '12345' }, at);
  check('подарочный аккаунт: код без запроса — понятная ошибка', giftCodeNoStart.status === 400 && /запросите код/i.test(giftCodeNoStart.json?.message ?? ''), JSON.stringify(giftCodeNoStart.json)?.slice(0, 160));
  // Два колеса: у премиум своё колесо и свои призы
  const w2 = await call('GET', '/api/wheel', undefined, token, dev);
  const premSlugs = (w2.json?.premiumSectors ?? []).map((x) => x.prize.slug);
  check('два колеса: премиум-колесо со своими призами', w2.json?.wheels?.mode === 'DUAL' && premSlugs.includes('gem') && !premSlugs.includes('bear'), premSlugs.join(','));
  const meP = await call('GET', '/api/auth/me', undefined, token, dev);
  check('премиум-крутки: шанс ×10 по умолчанию', meP.json?.paidMultiplier === 10, String(meP.json?.paidMultiplier));
  const grantPrem = await call('POST', '/api/admin/users/grant', { target: 'SELECTED', ids: [meP.json?.id], premium: 1, spins: 1, reason: 'test' }, at, { 'x-admin-confirm': 'yes' });
  const meP2 = await call('GET', '/api/auth/me', undefined, token, dev);
  check('начисление: обычные и премиум-крутки отдельно', grantPrem.json?.updated === 1 && meP2.json?.paidSpins === (meP.json?.paidSpins ?? 0) + 1, `${meP.json?.paidSpins} → ${meP2.json?.paidSpins}`);
  const premSpin = await call('POST', '/api/spin', { key: 'premium-key-0002', mode: 'premium' }, token, dev);
  const premIds = new Set((w2.json?.premiumSectors ?? []).map((x) => x.id));
  check('премиум-крутка крутит премиум-колесо', premSpin.status === 201 && premSpin.json?.wheel === 'PREMIUM' && premIds.has(premSpin.json?.sectorId), JSON.stringify({ s: premSpin.status, w: premSpin.json?.wheel, c: premSpin.json?.code }));
  const modeSingle = await call('PUT', '/api/admin/wheel/mode', { mode: 'SINGLE' }, at);
  const w3 = await call('GET', '/api/wheel', undefined, token, dev);
  check('режим «одно колесо»: премиум-колесо скрыто', modeSingle.status === 200 && w3.json?.premiumSectors === null && w3.json?.wheels?.mode === 'SINGLE', JSON.stringify(w3.json?.wheels));
  await call('PUT', '/api/admin/wheel/mode', { mode: 'DUAL' }, at);
  // NFT «Фламинго» на обоих колёсах, остаток 1
  const prz = (await call('GET', '/api/admin/prizes', undefined, at)).json ?? [];
  const fl = prz.find((x) => x.slug === 'nft_flamingo');
  check('NFT Фламинго: оба колеса, остаток 1', fl?.type === 'NFT' && fl?.stock === 1 && fl?.wheels?.includes('REGULAR') && fl?.wheels?.includes('PREMIUM') && fl?.weightPpm === 5 && fl?.premiumWeightPpm === 5, JSON.stringify(fl));
  const nftNew = await call('POST', '/api/admin/prizes', { slug: 'nft_test', name: 'NFT Тест', type: 'NFT', imageUrl: '/prizes/flamingo.webp', coinValue: 0, weightPpm: 3, premiumWeightPpm: 4, stock: 1, wheels: ['PREMIUM'] }, at);
  const nftList = (await call('GET', '/api/admin/nft', undefined, at)).json;
  const nt = nftList?.prizes?.find((x) => x.slug === 'nft_test');
  check('создание NFT из админки — сразу на выбранном колесе', nftNew.status === 201 && nt?.wheels?.length === 1 && nt.wheels[0] === 'PREMIUM', JSON.stringify(nt));
  const nftBig = await call('POST', '/api/admin/prizes', { slug: 'nft_big', name: 'NFT', type: 'NFT', imageUrl: '/x.webp', coinValue: 0, weightPpm: 50 }, at);
  check('NFT: вес больше 5 ppm отклонён понятно', nftBig.status === 400 && /5 ppm/.test(nftBig.json?.message ?? ''), JSON.stringify(nftBig.json));
  const dupSlug = await call('POST', '/api/admin/prizes', { slug: 'nft_test', name: 'Дубль', type: 'REAL', imageUrl: '/x.webp', coinValue: 1, weightPpm: 0 }, at);
  check('приз: занятый код — понятная ошибка', dupSlug.status === 400 && /занят/.test(dupSlug.json?.message ?? ''), JSON.stringify(dupSlug.json));
  const both = await call('PUT', `/api/admin/prizes/${prz.find((x) => x.slug === 'cup')?.id}`, { wheels: ['REGULAR', 'PREMIUM'] }, at);
  const cupNow = (await call('GET', '/api/admin/prizes', undefined, at)).json?.find((x) => x.slug === 'cup');
  check('приз ставится на оба колеса из формы', both.status === 200 && cupNow?.wheels?.length === 2, JSON.stringify(cupNow?.wheels));
  await call('PUT', `/api/admin/prizes/${cupNow?.id}`, { wheels: ['PREMIUM'] }, at);
  const wFl = (await call('GET', '/api/wheel', undefined, token, dev)).json;
  check('Фламинго виден на обоих колёсах в мини-аппе', wFl?.sectors?.some((x) => x.prize.slug === 'nft_flamingo') && wFl?.premiumSectors?.some((x) => x.prize.slug === 'nft_flamingo'));

  // Своя коллекция «как кепки»
  const prizesList = await call('GET', '/api/admin/prizes', undefined, at);
  const rose = prizesList.json?.find((x) => x.slug === 'rose');
  const col = await call('POST', '/api/admin/collectibles', { name: 'Сердечки', emojiId: '5400365459923049246', target: 3, rewardPrizeId: rose?.id }, at);
  const cols = await call('GET', '/api/admin/collectibles', undefined, at);
  const colPrize = (await call('GET', '/api/admin/prizes', undefined, at)).json?.find((x) => x.collectibleId === col.json?.id);
  check('коллекция создана вместе с призом-сектором', col.status === 201 && cols.json?.some((c) => c.id === col.json?.id) && colPrize?.type === 'CAPS', JSON.stringify(col.json)?.slice(0, 160));
  const colGrant = await call('POST', '/api/admin/users/grant', { target: 'SELECTED', ids: [meP.json?.id], caps: 3, collectibleId: col.json?.id, reason: 'test' }, at, { 'x-admin-confirm': 'yes' });
  const colClaim = await call('POST', '/api/caps/claim', { key: 'col-key-0001', collectibleId: col.json?.id }, token, dev);
  check('коллекция: 3 «Сердечка» → Роза в инвентаре', colGrant.json?.updated === 1 && colClaim.status === 201 && colClaim.json?.prize?.slug === 'rose', JSON.stringify(colClaim.json)?.slice(0, 160));
  // Премиум-крутка за звёзды с баланса (цена из админки)
  const setPrice = await call('PUT', '/api/admin/wheel/mode', { premiumSpinCoins: 7 }, at);
  const meC = (await call('GET', '/api/auth/me', undefined, token, dev)).json;
  await call('POST', '/api/admin/users/grant', { target: 'SELECTED', ids: [meC.id], coins: 7 - meC.coins, premium: -(meC.paidSpins ?? 0), reason: 'test' }, at, { 'x-admin-confirm': 'yes' });
  const meC2 = (await call('GET', '/api/auth/me', undefined, token, dev)).json;
  const coinSpin = await call('POST', '/api/spin', { key: 'coins-prem-0001', mode: 'premium' }, token, dev);
  check('премиум-крутка за 7 звёзд с баланса', setPrice.status === 200 && meC2.paidSpins === 0 && meC2.coins === 7 && coinSpin.status === 201 && coinSpin.json?.wheel === 'PREMIUM' && coinSpin.json?.me?.coins === meC2.coins - 7 + (coinSpin.json?.coinsAwarded ?? 0), JSON.stringify({ s: coinSpin.status, c: coinSpin.json?.code, before: meC2.coins, after: coinSpin.json?.me?.coins }));
  check('цена премиум-крутки видна в мини-аппе', coinSpin.json?.me?.ui?.premiumSpinCoins === 7);
  const left = coinSpin.json?.me?.coins ?? 0;
  if (left) await call('POST', '/api/admin/users/grant', { target: 'SELECTED', ids: [meC.id], coins: -left, reason: 'test' }, at, { 'x-admin-confirm': 'yes' });
  const noCoins = await call('POST', '/api/spin', { key: 'coins-prem-0002', mode: 'premium' }, token, dev);
  check('без звёзд и премиум-круток — понятная ошибка', noCoins.status === 400 && noCoins.json?.code === 'NO_PREMIUM' && /7 звёзд/.test(noCoins.json?.message ?? ''), JSON.stringify(noCoins.json));
  check('контакт для вывода по умолчанию @durovrelayeRR', meC.ui?.contactUsername === '@durovrelayeRR' && /\{username\}/.test(meC.ui?.texts?.['win.claim'] ?? ''), JSON.stringify(meC.ui));
  const setContact = await call('PUT', '/api/admin/settings/withdrawal', { contactUsername: '@my_gifts_bot' }, at);
  const meD = (await call('GET', '/api/auth/me', undefined, token, dev)).json;
  check('контакт для вывода меняется в админке', setContact.status === 200 && meD.ui?.contactUsername === '@my_gifts_bot', JSON.stringify(meD.ui?.contactUsername));
  const badContact = await call('PUT', '/api/admin/settings/withdrawal', { contactUsername: 'не юзернейм' }, at);
  check('контакт для вывода: неверный @username отклонён', badContact.status === 400);
  const invNow = (await call('GET', '/api/inventory', undefined, token, dev)).json;
  const anyItem = invNow?.items?.[0];
  const exSpins = anyItem ? await call('POST', `/api/inventory/${anyItem.id}/exchange-spins`, {}, token, dev) : { status: 403, json: { code: 'NOT_ALLOWED' } };
  check('обмен подарка на прокруты отключён', exSpins.status === 403 && exSpins.json?.code === 'NOT_ALLOWED', JSON.stringify(exSpins.json));
  const tasksNow = (await call('GET', '/api/tasks', undefined, token, dev)).json ?? [];
  check('базовые задания без звёзд', tasksNow.length > 0 && tasksNow.every((t) => t.rewardCoins === 0), JSON.stringify(tasksNow.map((t) => [t.kind, t.rewardCoins, t.rewardSpins])));
  const brand = (await call('GET', '/api/auth/me', undefined, token, dev)).json?.ui;
  check('проигрыш: премиум-эмодзи 🎁 вместо птенца', brand?.loseEmojiId === '5400365459923049246', JSON.stringify(brand));
  const welcomeTxt = (await call('GET', '/api/admin/content', undefined, at)).json?.['bot.welcome'] ?? '';
  check('новый текст до проверки (без «Колеса Фортуны»)', !welcomeTxt.includes('Колесо Фортуны') && welcomeTxt.includes('tg-emoji'), welcomeTxt.slice(0, 80));
  const premNo = await call('POST', '/api/spin', { key: 'premium-key-0001', mode: 'premium' }, token, dev);
  check('премиум-крутка без запаса → NO_PREMIUM', premNo.status === 400 && premNo.json?.code === 'NO_PREMIUM', JSON.stringify(premNo.json));
  const badWelcome = await call('PUT', '/api/admin/settings/welcome', { buttonsJson: '[[{"text":""}]]' }, at);
  check('приветствие: неверные кнопки отклонены', badWelcome.status === 400, String(badWelcome.status));
  const okWelcome = await call('PUT', '/api/admin/settings/welcome', { buttonsJson: JSON.stringify([[{ text: 'Открыть', webApp: true, style: 'primary', emoji: '5400365459923049246' }]]) }, at);
  check('приветствие: цветная кнопка с премиум-эмодзи сохраняется', okWelcome.status === 200, String(okWelcome.status));
  const cat = await call('GET', '/api/inventory', undefined, token, dev);
  check('Самоцвет переименован в Алмаз', cat.json?.catalog?.some((p) => p.slug === 'gem' && p.name === 'Алмаз'), JSON.stringify(cat.json?.catalog?.find((p) => p.slug === 'gem')));
  const gwEmoji = await call('POST', '/api/admin/giveaways', { title: '<tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji> Неделя <script>x</script>роз', description: '<b>Жирный</b> <tg-spoiler>тайна</tg-spoiler>', finishMode: 'MANUAL', prizes: [{ placeFrom: 1, placeTo: 1, customName: 'iPhone 16' }] }, at);
  check('розыгрыш: заголовок с премиум-эмодзи, лишнее вычищено, приз по названию', gwEmoji.status === 201 && gwEmoji.json?.title === '<tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji> Неделя xроз' && gwEmoji.json?.prizes?.[0]?.name === 'iPhone 16', JSON.stringify(gwEmoji.json)?.slice(0, 220));
  const gwCreate = await call('POST', '/api/admin/giveaways', { title: 'Тест', finishMode: 'MANUAL', conditions: { captcha: true }, prizes: [{ placeFrom: 1, placeTo: 1, coins: 10 }] }, at);
  check('розыгрыш: создан', gwCreate.status === 201 && gwCreate.json?.status === 'DRAFT', JSON.stringify(gwCreate.json)?.slice(0, 200));
  const gwId = gwCreate.json?.id;
  const gwPub = await call('POST', `/api/admin/giveaways/${gwId}/publish`, {}, at);
  check('розыгрыш: опубликован, хеш seed виден', gwPub.json?.status === 'ACTIVE' && /^[0-9a-f]{64}$/.test(gwPub.json?.seedHash ?? ''), JSON.stringify(gwPub.json)?.slice(0, 200));
  const gwJoin = await call('POST', `/api/giveaways/${gwId}/join`, { key: 'join-key-123' }, token, dev);
  check('розыгрыш: игрок вступил, билет №1', gwJoin.json?.joined === true && gwJoin.json?.ticket === 1, JSON.stringify(gwJoin.json)?.slice(0, 200));
  const gwJoin2 = await call('POST', `/api/giveaways/${gwId}/join`, { key: 'join-key-123' }, token, dev);
  check('розыгрыш: повторное вступление без дубля', gwJoin2.json?.ticket === 1);
  const gwFin = await call('POST', `/api/admin/giveaways/${gwId}/finish`, {}, at);
  check('розыгрыш: итоги подведены', gwFin.json?.winners === 1, JSON.stringify(gwFin.json));
  const gwView = await call('GET', `/api/giveaways/${gwId}`, undefined, token, dev);
  check('розыгрыш: игрок — победитель, seed раскрыт', gwView.json?.myPlace === 1 && gwView.json?.seed?.length === 64, JSON.stringify(gwView.json)?.slice(0, 200));
  const admNo = await call('GET', '/api/admin/dashboard');
  check('админ: без токена → 401', admNo.status === 401);
  const userAsAdmin = await call('GET', '/api/admin/dashboard', undefined, token);
  check('админ: токен игрока не подходит', userAsAdmin.status === 401);

  const sess = await fetch(`${base}/api/admin/gift/session-file`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from('SQLite format 3\0') });
  check('импорт .session без входа в админку → 401', sess.status === 401, String(sess.status));
  const sessUser = await fetch(`${base}/api/admin/gift/session-file`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${token}` }, body: Buffer.from('x') });
  check('импорт .session с токеном игрока → 401', sessUser.status === 401, String(sessUser.status));

  const wh = await call('POST', '/bot/webhook', { update_id: 1 });
  check('webhook без секрета → 401', wh.status === 401);

  // Graceful shutdown
  server.kill('SIGTERM');
  const code = await new Promise((r) => server.on('exit', r));
  check('graceful shutdown (exit 0)', code === 0, String(code));
  if (failures) console.log(log.split('\n').filter((l) => l.includes('"error"')).slice(-15).join('\n'));
} catch (err) {
  failures++;
  console.error('FAIL smoke crashed:', err?.stderr?.toString() ?? err);
} finally {
  if (server && server.exitCode === null) server.kill('SIGKILL');
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} проверок не прошли` : '\nВсе проверки прошли');
process.exit(failures ? 1 : 0);
