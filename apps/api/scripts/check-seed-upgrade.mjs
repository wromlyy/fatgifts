#!/usr/bin/env node
/**
 * Проверка обновления seed на существующей базе (после `pnpm --filter @fw/api build`):
 *   node apps/api/scripts/check-seed-upgrade.mjs
 * 1) колесо со старой раскладкой по умолчанию перестраивается (10 секторов, по подарку на цену);
 * 2) колесо, изменённое админом, не трогается.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(apiDir, 'package.json'));
const dir = mkdtempSync(join(tmpdir(), 'fw-seed-'));
process.env.DATABASE_URL = `file:${join(dir, 'app.db')}`;
process.env.ADMIN_IDS = '111111';
execFileSync(join(apiDir, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: apiDir, env: process.env, stdio: 'pipe' });

const { PrismaClient } = require('@prisma/client');
const { runSeed } = require(join(apiDir, 'dist/seed/seed.js'));
const prisma = new PrismaClient();
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
};
const order = async (wheel = 'REGULAR') => (await prisma.wheelSector.findMany({ where: { wheel }, include: { prize: true }, orderBy: { position: 'asc' } })).map((s) => s.prize.slug);

async function setLayout(slugs) {
  await prisma.wheelSector.deleteMany({ where: { wheel: 'REGULAR' } });
  const prizes = new Map((await prisma.prize.findMany()).map((p) => [p.slug, p]));
  for (const [i, slug] of slugs.entries()) await prisma.wheelSector.create({ data: { prizeId: prizes.get(slug).id, position: i } });
}

try {
  await runSeed(prisma);
  check('новая база: 10 секторов + NFT Фламинго', (await order()).length === 11 && (await order()).at(-1) === 'nft_flamingo' && (await order('PREMIUM')).includes('nft_flamingo'), (await order()).join(','));
  check('премиум-колесо создано со своими призами', (await order('PREMIUM')).includes('gem') && !(await order('PREMIUM')).includes('bear'), (await order('PREMIUM')).join(','));
  check('коллекция «Кепки» с наградой «Мишка»', (await prisma.collectible.findUnique({ where: { id: 'caps' } }))?.rewardPrizeId === (await prisma.prize.findUnique({ where: { slug: 'bear' } })).id);
  const gifts = new Set((await prisma.wheelSector.findMany({ where: { wheel: 'REGULAR' }, include: { prize: true } })).filter((s) => s.prize.type === 'REAL').map((s) => s.prize.coinValue));
  check('на колесе кепки, звёзд нет', (await order()).includes('caps') && !(await order()).includes('coins'));
  check('на колесе по одному подарку на цену', [...gifts].sort((a, b) => a - b).join(',') === '15,25,50,100');

  // Старая раскладка из 17 секторов → перестраивается
  await setLayout(['bear', 'empty', 'gift', 'coins', 'heart', 'rocket', 'empty', 'ring', 'cake', 'champagne', 'empty', 'gem', 'rose', 'coins', 'bouquet', 'empty', 'cup']);
  await prisma.prize.updateMany({ where: { slug: 'heart' }, data: { weightPpm: 1800 } });
  await runSeed(prisma);
  check('старое колесо (17) перестроено в 10', (await order()).length === 10, (await order()).join(','));
  check('вес снятого подарка обнулён', (await prisma.prize.findUnique({ where: { slug: 'heart' } })).weightPpm === 0);

  // Колесо со звёздами (10 секторов, прошлая версия) → кепки вместо звёзд
  await setLayout(['bear', 'empty', 'coins', 'rose', 'empty', 'rocket', 'coins', 'empty', 'ring', 'empty']);
  await prisma.prize.updateMany({ where: { slug: 'coins' }, data: { weightPpm: 150_000 } });
  await runSeed(prisma);
  check('звёзды на колесе заменены кепками', (await order()).filter((s) => s === 'caps').length === 2 && !(await order()).includes('coins'), (await order()).join(','));
  check('звёзды больше не выпадают (вес 0)', (await prisma.prize.findUnique({ where: { slug: 'coins' } })).weightPpm === 0);

  // Старые задания со звёздами → прокруты (если админ не менял награду)
  await prisma.task.updateMany({ where: { kind: 'DAILY' }, data: { rewardCoins: 2, rewardSpins: 0 } });
  await prisma.task.updateMany({ where: { kind: 'STREAK' }, data: { rewardCoins: 15, rewardSpins: 0 } });
  await runSeed(prisma);
  const tk = await prisma.task.findMany({ where: { kind: { in: ['DAILY', 'STREAK'] } } });
  check('задания: звёзды заменены прокрутами', tk.length === 2 && tk.every((t) => t.rewardCoins === 0 && t.rewardSpins > 0), JSON.stringify(tk.map((t) => [t.kind, t.rewardCoins, t.rewardSpins])));

  // Контакт для вывода: старый @durovrelyar → @durovrelayeRR, свой — не трогаем
  const wKey = { key: 'settings.withdrawal' };
  const w0 = JSON.parse((await prisma.setting.findUnique({ where: wKey })).value);
  await prisma.setting.update({ where: wKey, data: { value: JSON.stringify({ ...w0, contactUsername: '@durovrelyar' }) } });
  await runSeed(prisma);
  check('контакт для вывода обновлён на @durovrelayeRR', JSON.parse((await prisma.setting.findUnique({ where: wKey })).value).contactUsername === '@durovrelayeRR');
  await prisma.setting.update({ where: wKey, data: { value: JSON.stringify({ ...w0, contactUsername: '@my_own' }) } });
  await runSeed(prisma);
  check('свой контакт админа не тронут', JSON.parse((await prisma.setting.findUnique({ where: wKey })).value).contactUsername === '@my_own');

  // Колесо, изменённое админом, не трогаем
  const custom = ['heart', 'empty', 'cup', 'empty'];
  await setLayout(custom);
  await runSeed(prisma);
  check('колесо админа не тронуто', (await order()).join(',') === custom.join(','), (await order()).join(','));
} finally {
  await prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} проверок не прошли` : '\nВсе проверки прошли');
process.exitCode = failures ? 1 : 0;
