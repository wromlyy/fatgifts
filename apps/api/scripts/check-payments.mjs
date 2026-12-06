#!/usr/bin/env node
/**
 * Проверка начислений по оплате Telegram Stars на временной SQLite (после `pnpm --filter @fw/api build`):
 *   node apps/api/scripts/check-payments.mjs
 * Покупка подарка в магазине (GIFT_PURCHASE), взнос в розыгрыш (GIVEAWAY_ENTRY), пакет прокрутов,
 * повторная доставка апдейта, закрытый розыгрыш / закончившийся подарок → звёзды на баланс.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(apiDir, 'package.json'));
const dir = mkdtempSync(join(tmpdir(), 'fw-pay-'));
process.env.DATABASE_URL = `file:${join(dir, 'app.db')}`;
process.env.NODE_ENV = 'test';
execFileSync(join(apiDir, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: apiDir, env: process.env, stdio: 'pipe' });

const { PrismaClient } = require('@prisma/client');
const { runSeed } = require(join(apiDir, 'dist/seed/seed.js'));
const { PaymentsService } = require(join(apiDir, 'dist/payments/payments.service.js'));
const prisma = new PrismaClient();
const emitted = [];
const settings = { get: async (k) => (k === 'economy' ? { coinsPerStar: 1 } : {}) };
const svc = new PaymentsService(prisma, {}, settings, { emit: (e, p) => emitted.push([e, p]) }, { event: async () => undefined }, {});

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
};
let n = 0;
const pay = (payment) => svc.onSuccessfulPayment(Number(payment.tg), { currency: 'XTR', total_amount: payment.amountStars, invoice_payload: payment.payload, telegram_payment_charge_id: `ch_${++n}` });

try {
  await runSeed(prisma);
  const user = await prisma.user.create({ data: { telegramId: '555', refCode: 'pay555', captchaPassedAt: new Date() } });
  const bear = await prisma.prize.findUniqueOrThrow({ where: { slug: 'bear' } });

  // 1. Покупка подарка по реальной цене
  const p1 = await prisma.payment.create({ data: { userId: user.id, purpose: 'GIFT_PURCHASE', payload: 'b_1', amountStars: bear.starCost, metaJson: JSON.stringify({ prizeId: bear.id }) } });
  await pay({ ...p1, tg: '555' });
  const items = await prisma.inventoryItem.findMany({ where: { userId: user.id, prizeId: bear.id, source: 'PURCHASE' } });
  check('покупка: Мишка в инвентаре', items.length === 1);
  check('покупка: цена = реальная цена подарка (15 Stars)', p1.amountStars === 15, String(p1.amountStars));
  // Повторная доставка того же апдейта
  await svc.onSuccessfulPayment(555, { currency: 'XTR', total_amount: p1.amountStars, invoice_payload: 'b_1', telegram_payment_charge_id: `ch_${n}` });
  check('покупка: повтор апдейта не создаёт второй подарок', (await prisma.inventoryItem.count({ where: { userId: user.id, source: 'PURCHASE' } })) === 1);

  // 2. Подарок закончился между счётом и оплатой → звёзды на баланс
  await prisma.prize.update({ where: { id: bear.id }, data: { stock: 0 } });
  const p2 = await prisma.payment.create({ data: { userId: user.id, purpose: 'GIFT_PURCHASE', payload: 'b_2', amountStars: 15, metaJson: JSON.stringify({ prizeId: bear.id }) } });
  await pay({ ...p2, tg: '555' });
  check('покупка: подарок закончился → 15 звёзд на баланс', (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).coins === 15);
  await prisma.prize.update({ where: { id: bear.id }, data: { stock: null } });

  // 3. Взнос в розыгрыш Stars → билет
  const g = await prisma.giveaway.create({ data: { title: 'T', status: 'ACTIVE', finishMode: 'MANUAL', conditionsJson: JSON.stringify({ fee: { amount: 25, currency: 'XTR' } }) } });
  const p3 = await prisma.payment.create({ data: { userId: user.id, purpose: 'GIVEAWAY_ENTRY', payload: 'g_1', amountStars: 25, metaJson: JSON.stringify({ giveawayId: g.id }) } });
  await pay({ ...p3, tg: '555' });
  const entry = await prisma.giveawayEntry.findUnique({ where: { giveawayId_userId: { giveawayId: g.id, userId: user.id } } });
  check('розыгрыш: после оплаты взноса игрок участвует', entry?.ticket === 1 && entry?.feePaid === 25, JSON.stringify(entry));
  check('розыгрыш: событие giveaway.joined', emitted.some(([e]) => e === 'giveaway.joined'));

  // 4. Розыгрыш закрыт → взнос звёздами на баланс, участия нет
  const g2 = await prisma.giveaway.create({ data: { title: 'T2', status: 'FINISHED', finishMode: 'MANUAL' } });
  const p4 = await prisma.payment.create({ data: { userId: user.id, purpose: 'GIVEAWAY_ENTRY', payload: 'g_2', amountStars: 10, metaJson: JSON.stringify({ giveawayId: g2.id }) } });
  await pay({ ...p4, tg: '555' });
  const u4 = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  check('розыгрыш закрыт: участия нет, 10 звёзд на баланс', !(await prisma.giveawayEntry.findFirst({ where: { giveawayId: g2.id } })) && u4.coins === 25, String(u4.coins));

  // 5. Пакет прокрутов
  const pkg = await prisma.starPackage.findFirstOrThrow({ where: { priceStars: 10 } });
  const p5 = await prisma.payment.create({ data: { userId: user.id, purpose: 'SPIN_PACKAGE', payload: 'p_1', amountStars: 10, packageId: pkg.id } });
  await pay({ ...p5, tg: '555' });
  const u5 = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  check('пакет прокрутов: +1 прокрут за Stars (повышенный шанс)', u5.paidSpins === 1 && u5.spinsBalance === 0, `${u5.paidSpins}/${u5.spinsBalance}`);
  check('Stars потрачено учтено по всем оплатам', u5.starsSpent === 15 + 15 + 25 + 10 + 10, String(u5.starsSpent));
} finally {
  await prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} проверок не прошли` : '\nВсе проверки прошли');
process.exitCode = failures ? 1 : 0;
