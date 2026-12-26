/**
 * Идемпотентный seed: запускается при каждом старте контейнера.
 * - призы upsert по slug, но существующие значения, изменённые в админке, НЕ перезаписываются;
 * - сектора, пакеты, задания создаются, только если таблицы пусты;
 * - настройки и тексты создаются, только если ключа ещё нет;
 * - админы из ADMIN_IDS добавляются (первый — OWNER), роли существующих не меняются.
 */
import { PrismaClient } from '@prisma/client';
import { applyPremiumChances } from './premium-chances';
import { DEFAULT_CONTENT, DEFAULT_SETTINGS, ROAD_LEVEL_IDS, SETTINGS_SECTIONS, roadTable, type GameSettings, type RoadLevel, type RoadTable } from '@fw/shared';

interface SeedPrize {
  slug: string;
  name: string;
  type: 'REAL' | 'VIRTUAL' | 'COINS' | 'CAPS' | 'EMPTY' | 'NFT';
  imageUrl: string;
  coinValue: number;
  coinsAmount?: number;
  weightPpm: number;
  starCost: number;
  withdrawable: boolean;
  visualWeight: number;
  sortOrder: number;
  color: string | null;
  telegramGiftId?: string;
  stock?: number | null;
  dailyLimit?: number | null;
  weeklyLimit?: number | null;
}

// Сумма весов подарков = 10 000 ppm = 1% (база). Сервер масштабирует их до текущего шанса игрока.
// Сумма всех весов = 1 000 000 (100%): «Пусто» = 1 000 000 − подарки − звёзды.
// Подарки — настоящие подарки Telegram (telegramGiftId); картинки — apps/webapp/public/prizes/*.webp.
const gift = (slug: string, name: string, telegramGiftId: string, coinValue: number, weightPpm: number, sortOrder: number): SeedPrize => ({
  slug, name, type: 'REAL', imageUrl: `/prizes/${slug}.webp`, coinValue, weightPpm, starCost: coinValue, withdrawable: true, visualWeight: 10, sortOrder, color: null, telegramGiftId,
});

export const SEED_PRIZES: SeedPrize[] = [
  // Ангел получает часть веса подарков за 50 звёзд после настройки обоих колёс.
  // Остальные подарки не разыгрываются на колесе (вес 0), но доступны за звёзды и в розыгрышах.
  gift('bear', 'Мишка', '5170233102089322756', 15, 3600, 1),
  gift('rose', 'Роза', '5168103777563050263', 25, 3000, 2),
  gift('rocket', 'Ракета', '5170564780938756245', 50, 2200, 3),
  gift('ring', 'Кольцо', '5170690322832818290', 100, 1200, 4),
  gift('heart', 'Сердце', '5170145012310081615', 15, 0, 5),
  gift('gift', 'Подарок', '5170250947678437525', 25, 0, 6),
  gift('cake', 'Торт', '5170144170496491616', 50, 0, 7),
  gift('bouquet', 'Букет', '5170314324215857265', 50, 0, 8),
  gift('champagne', 'Шампанское', '6028601630662853006', 50, 0, 9),
  gift('cup', 'Кубок', '5168043875654172773', 100, 0, 10),
  gift('gem', 'Алмаз', '5170521118301225164', 100, 0, 11),
  gift('angel', 'Мишка-ангел', '5868290979907241513', 50, 0, 12),
  // Кепки вместо звёзд: 1 кепка за сектор; N кепок (settings.caps.target, по умолчанию 4) = Мишка.
  { slug: 'caps', name: 'Кепка', type: 'CAPS', imageUrl: '/api/caps/icon', coinValue: 0, coinsAmount: 1, weightPpm: 50_000, starCost: 0, withdrawable: false, visualWeight: 10, sortOrder: 19, color: null },
  // Звёзды на колесе больше не выпадают (вес 0); приз оставлен для старых прокрутов в истории.
  { slug: 'coins', name: 'Звёзды', type: 'COINS', imageUrl: '/prizes/star.svg', coinValue: 0, coinsAmount: 3, weightPpm: 0, starCost: 0, withdrawable: false, visualWeight: 10, sortOrder: 20, color: null },
  { slug: 'empty', name: 'Мимо', type: 'EMPTY', imageUrl: '/prizes/empty.svg', coinValue: 0, weightPpm: 940_000, starCost: 0, withdrawable: false, visualWeight: 10, sortOrder: 30, color: null },
];

/** Порядок секторов: каждый выигрываемый приз есть на колесе, «Мимо» — между подарками. */
const SECTOR_ORDER = ['bear', 'empty', 'caps', 'rose', 'empty', 'rocket', 'caps', 'empty', 'ring', 'empty'];

/**
 * Прежние раскладки по умолчанию. Если колесо в базе совпадает с одной из них (админ его не менял),
 * при обновлении оно перестраивается по SECTOR_ORDER. Изменённое админом колесо не трогаем.
 */
/** Старые тексты по умолчанию: если админ их не менял — заменяются новыми. */
const LEGACY_TEXTS: Record<string, string[]> = {
  'bot.welcome': ['Добро пожаловать в «Колесо Фортуны».\nКрутите колесо, собирайте подарки и копите звёзды. Чтобы продолжить, пройдите короткую проверку.'],
  'app.rules': ['Каждый прокрут разыгрывается на сервере. Шанс выигрыша подарка складывается из базы, серии и активных друзей и не превышает потолка. Ультра-редкий приз выпадает крайне редко, бонусы на него не действуют. Покупки — только Telegram Stars.'],
};

/** Премиум-колесо (режим «два колеса»): дорогие подарки. Веса — пропорции подарков на этом колесе. */
const PREMIUM_ORDER = ['gem', 'empty', 'caps', 'cup', 'empty', 'champagne', 'bouquet', 'empty', 'ring', 'caps', 'cake', 'empty'];
const PREMIUM_WEIGHTS: Record<string, number> = { gem: 1500, cup: 1500, ring: 1500, champagne: 2000, bouquet: 2000, cake: 1500, caps: 200_000 };

const LEGACY_SECTOR_ORDERS = [
  ['bear', 'empty', 'coins', 'rose', 'empty', 'rocket', 'coins', 'empty', 'ring', 'empty'],
  ['bear', 'empty', 'coins', 'rose', 'empty', 'heart', 'nft', 'empty', 'cake', 'coins', 'empty', 'ring'],
  ['bear', 'empty', 'gift', 'coins', 'heart', 'rocket', 'empty', 'ring', 'cake', 'champagne', 'empty', 'gem', 'rose', 'coins', 'bouquet', 'empty', 'cup'],
];

/** Старые нарисованные картинки (до настоящих подарков) — заменяются при обновлении. */
const LEGACY_IMAGE = /^\.?\/prizes\/[a-z]+\.svg$/;

/** Однократное обновление существующих колёс без сброса настроек и изменения суммы весов. */
export async function addAngelToWheels(prisma: PrismaClient) {
  const key = 'upgrade.angel-5868290979907241513';
  await prisma.$transaction(async (tx) => {
    if (await tx.setting.findUnique({ where: { key } })) return;
    const angel = await tx.prize.findUniqueOrThrow({ where: { slug: 'angel' } });
    for (const wheel of ['REGULAR', 'PREMIUM'] as const) {
      const field = wheel === 'REGULAR' ? 'weightPpm' : 'premiumWeightPpm';
      const sectors = await tx.wheelSector.findMany({ where: { wheel }, include: { prize: true } });
      if (!sectors.some((s) => s.prizeId === angel.id)) {
        const position = Math.max(-1, ...sectors.map((s) => s.position)) + 1;
        await tx.wheelSector.create({ data: { wheel, position, prizeId: angel.id, visualWeight: angel.visualWeight, label: angel.name } });
      }
      // На новой базе премиум-пресет уже учёл ангела.
      if (angel[field] > 0) continue;
      const candidates = sectors.filter((s) => s.enabled && s.prize.enabled && s.prize.type === 'REAL' && s.prize[field] > 1);
      const donor = candidates.find((s) => s.prize.slug === 'rocket')
        ?? candidates.find((s) => s.prize.starCost === 50)
        ?? candidates.sort((a, b) => b.prize[field] - a.prize[field])[0];
      if (!donor) continue;
      const share = Math.floor(donor.prize[field] / 2);
      await tx.prize.update({ where: { id: donor.prizeId }, data: { [field]: { decrement: share } } });
      await tx.prize.update({ where: { id: angel.id }, data: { [field]: share } });
    }
    await tx.setting.create({ data: { key, value: 'applied', updatedBy: 'seed' } });
  });
}

/** Прежние таблицы «Дороги» по умолчанию: одинаковый возврат 95% на всех полосах. */
const OLD_ROAD_HIT: Record<RoadLevel, number> = { EASY: 8, MEDIUM: 16, HARD: 24, HARDCORE: 40 };
export function oldRoadTable(level: RoadLevel): RoadTable {
  const { hits } = roadTable(level, OLD_ROAD_HIT[level], 5);
  let value = 95;
  return { hits, mults: hits.map((h) => Math.max(100, Math.floor((value /= 1 - h / 100) + 1e-9))) };
}
const OLD_CHANCE: Record<string, number> = { basePpm: 10_000, streakBonusPpmPerDay: 3_000, friendBonusPpm: 5_000, capPpm: 100_000, boostedExtraPpm: 5_000, exchangeSpinChancePpm: 10_000, paidCapPpm: 300_000 };

/** Однократно усложняет игру на существующей базе. Меняются только значения по умолчанию, которые админ не правил. */
export async function makeHarder(prisma: PrismaClient) {
  const key = 'upgrade.harder-20261226';
  await prisma.$transaction(async (tx) => {
    if (await tx.setting.findUnique({ where: { key } })) return;
    const road = await tx.setting.findUnique({ where: { key: 'settings.road' } });
    if (road) {
      const v = JSON.parse(road.value) as GameSettings['road'];
      for (const level of ROAD_LEVEL_IDS) {
        const old = oldRoadTable(level);
        const now = v.levels?.[level];
        if (!now || (String(now.hits) === String(old.hits) && String(now.mults) === String(old.mults))) v.levels = { ...v.levels, [level]: DEFAULT_SETTINGS.road.levels[level] };
      }
      await tx.setting.update({ where: { key: road.key }, data: { value: JSON.stringify(v) } });
    }
    const chance = await tx.setting.findUnique({ where: { key: 'settings.chance' } });
    if (chance) {
      const v = JSON.parse(chance.value) as Record<string, number>;
      // Шансы связаны между собой (база не выше потолка), поэтому меняем их только все вместе.
      if (Object.entries(OLD_CHANCE).every(([k, x]) => v[k] === x)) {
        for (const k of Object.keys(OLD_CHANCE)) v[k] = (DEFAULT_SETTINGS.chance as Record<string, number>)[k];
        await tx.setting.update({ where: { key: chance.key }, data: { value: JSON.stringify(v) } });
      }
    }
    const caps = await tx.prize.findUnique({ where: { slug: 'caps' } });
    const empty = await tx.prize.findUnique({ where: { slug: 'empty' } });
    if (caps?.weightPpm === 150_000 && empty) {
      await tx.prize.update({ where: { id: caps.id }, data: { weightPpm: 50_000 } });
      await tx.prize.update({ where: { id: empty.id }, data: { weightPpm: { increment: 100_000 } } });
    }
    await tx.setting.create({ data: { key, value: 'applied', updatedBy: 'seed' } });
  });
}

export async function runSeed(prisma: PrismaClient) {
  const adminIds = (process.env.ADMIN_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // 1. Настройки по разделам (только отсутствующие ключи)
  for (const section of SETTINGS_SECTIONS) {
    const key = `settings.${section}`;
    const existing = await prisma.setting.findUnique({ where: { key } });
    if (!existing) {
      await prisma.setting.create({ data: { key, value: JSON.stringify(DEFAULT_SETTINGS[section]), updatedBy: 'seed' } });
    } else {
      // Добавляем новые поля, появившиеся в коде, не трогая заданные админом.
      let current = JSON.parse(existing.value) as Record<string, unknown>;
      // Переход на дизайн в стиле Telegram: старая «золотая» тема по умолчанию заменяется новой.
      if (section === 'theme' && current.accent === '#FFD966' && current.bg === '#10141C') current = {};
      // Обычная бесплатная крутка — раз в 24 часа (было 4 часа по умолчанию).
      if (section === 'freeSpin' && current.intervalMinutes === 240) current = { ...current, intervalMinutes: 1440 };
      // Паки премиум-эмодзи из каталогов — добавляются, если библиотека ещё пустая.
      if (section === 'emoji' && Array.isArray(current.packs) && current.packs.length === 0) current = { ...current, packs: (DEFAULT_SETTINGS.emoji as { packs: string[] }).packs };
      // Контакт для вывода: старое значение по умолчанию → @durovrelayeRR.
      if (section === 'withdrawal' && (current.contactUsername === '@durovrelyar' || current.contactUsername === 'durovrelyar')) current = { ...current, contactUsername: '@durovrelayeRR' };
      // Премиум-крутки: ×10 вместо ×5 (если админ не менял).
      if (section === 'chance' && current.paidMultiplier === 5) current = { ...current, paidMultiplier: 10 };
      // Плашка проигрыша: премиум-эмодзи 🎁 вместо птенца.
      if (section === 'branding' && !current.loseEmojiId) current = { ...current, loseEmojiId: (DEFAULT_SETTINGS.branding as { loseEmojiId: string }).loseEmojiId };
      const merged = { ...(DEFAULT_SETTINGS[section] as object), ...current };
      if (JSON.stringify(merged) !== existing.value) {
        await prisma.setting.update({ where: { key }, data: { value: JSON.stringify(merged) } });
      }
    }
  }

  // 2. Тексты
  for (const [k, v] of Object.entries(DEFAULT_CONTENT)) {
    const key = `content.${k}`;
    const row = await prisma.setting.findUnique({ where: { key } });
    if (!row) await prisma.setting.create({ data: { key, value: JSON.stringify(v), updatedBy: 'seed' } });
    else if (LEGACY_TEXTS[k]?.includes(JSON.parse(row.value))) await prisma.setting.update({ where: { key }, data: { value: JSON.stringify(v), updatedBy: 'seed' } });
  }

  // 3. Призы
  for (const p of SEED_PRIZES) {
    const existing = await prisma.prize.findUnique({ where: { slug: p.slug } });
    // Переименование «Самоцвет» → «Алмаз» (если админ не менял название).
    if (existing && existing.slug === 'gem' && existing.name === 'Самоцвет') await prisma.prize.update({ where: { id: existing.id }, data: { name: 'Алмаз' } });
    if (existing && p.telegramGiftId) {
      // Существующая база: привязываем настоящий подарок и картинку, если админ их не менял.
      const patch: { telegramGiftId?: string; imageUrl?: string } = {};
      if (!existing.telegramGiftId) patch.telegramGiftId = p.telegramGiftId;
      if (LEGACY_IMAGE.test(existing.imageUrl)) patch.imageUrl = p.imageUrl;
      if (Object.keys(patch).length) await prisma.prize.update({ where: { id: existing.id }, data: patch });
      continue;
    }
    if (existing) continue;
    await prisma.prize.upsert({
      where: { slug: p.slug },
      update: {},
      create: {
        slug: p.slug,
        name: p.name,
        type: p.type,
        imageUrl: p.imageUrl,
        coinValue: p.coinValue,
        coinsAmount: p.coinsAmount ?? 0,
        weightPpm: p.weightPpm,
        starCost: p.starCost,
        withdrawable: p.withdrawable,
        visualWeight: p.visualWeight,
        sortOrder: p.sortOrder,
        color: p.color,
        telegramGiftId: p.telegramGiftId ?? null,
        stock: p.stock ?? null,
        dailyLimit: p.dailyLimit ?? null,
        weeklyLimit: p.weeklyLimit ?? null,
      },
    });
  }

  // 4. Сектора колеса
  const current = await prisma.wheelSector.findMany({ where: { wheel: 'REGULAR' }, include: { prize: true }, orderBy: { position: 'asc' } });
  const currentOrder = current.map((x) => x.prize.slug).join(',');
  if (current.length && LEGACY_SECTOR_ORDERS.some((o) => o.join(',') === currentOrder)) {
    // Старая раскладка по умолчанию: обновляем колесо и веса подарков, которые админ не менял.
    await prisma.wheelSector.deleteMany({ where: { wheel: 'REGULAR' } });
    await prisma.prize.updateMany({ where: { slug: 'coins', type: 'COINS', weightPpm: 150_000 }, data: { weightPpm: 0 } });
    for (const p of SEED_PRIZES) {
      if (p.type !== 'REAL') continue;
      await prisma.prize.updateMany({ where: { slug: p.slug, telegramGiftId: p.telegramGiftId ?? null }, data: { weightPpm: p.weightPpm } });
    }
  }
  if ((await prisma.wheelSector.count({ where: { wheel: 'REGULAR' } })) === 0) {
    const prizes = await prisma.prize.findMany();
    const bySlug = new Map(prizes.map((p) => [p.slug, p]));
    let position = 0;
    for (const slug of SECTOR_ORDER) {
      const prize = bySlug.get(slug);
      if (!prize) continue;
      await prisma.wheelSector.create({
        data: { prizeId: prize.id, position: position++, visualWeight: prize.visualWeight, label: prize.name },
      });
    }
  }

  // 4b. Коллекция «Кепки» (на случай новой базы — миграция создаёт её для старых)
  const bearPrize = await prisma.prize.findUnique({ where: { slug: 'bear' } });
  await prisma.collectible.upsert({
    where: { slug: 'caps' },
    create: { id: 'caps', slug: 'caps', name: 'Кепки', emojiId: '5400365459923049246', target: 4, rewardPrizeId: bearPrize?.id ?? null },
    update: {},
  });
  // На новой базе миграция создаёт «Кепки» раньше призов — дозаполняем награду.
  if (bearPrize) await prisma.collectible.updateMany({ where: { id: 'caps', rewardPrizeId: null }, data: { rewardPrizeId: bearPrize.id } });
  await prisma.prize.updateMany({ where: { type: 'CAPS', collectibleId: null }, data: { collectibleId: 'caps' } });

  // 4c. Премиум-колесо: создаётся один раз (если его ещё нет) вместе с весами подарков на нём.
  if ((await prisma.wheelSector.count({ where: { wheel: 'PREMIUM' } })) === 0) {
    const prizes = await prisma.prize.findMany();
    const bySlug = new Map(prizes.map((x) => [x.slug, x]));
    for (const [slug, w] of Object.entries(PREMIUM_WEIGHTS)) {
      const pr = bySlug.get(slug);
      if (pr && pr.premiumWeightPpm === 0) await prisma.prize.update({ where: { id: pr.id }, data: { premiumWeightPpm: w } });
    }
    let position = 0;
    for (const slug of PREMIUM_ORDER) {
      const prize = bySlug.get(slug);
      if (!prize) continue;
      await prisma.wheelSector.create({ data: { wheel: 'PREMIUM', prizeId: prize.id, position: position++, visualWeight: prize.visualWeight, label: prize.name } });
    }
  }

  // 4d. NFT «Фламинго»: на обоих колёсах, остаток 1 (создаётся один раз).
  if (!(await prisma.prize.findUnique({ where: { slug: 'nft_flamingo' } }))) {
    const nft = await prisma.prize.create({
      data: { slug: 'nft_flamingo', name: 'NFT Фламинго', type: 'NFT', imageUrl: '/prizes/flamingo.webp', coinValue: 0, weightPpm: 5, premiumWeightPpm: 5, stock: 1, starCost: 0, withdrawable: true, visualWeight: 8, sortOrder: 0, color: null },
    });
    // Вес NFT на обычном колесе — из «Пусто», чтобы сумма осталась 100%.
    await prisma.prize.updateMany({ where: { type: 'EMPTY', enabled: true, weightPpm: { gte: 5 } }, data: { weightPpm: { decrement: 5 } } });
    for (const wheel of ['REGULAR', 'PREMIUM']) {
      const last = await prisma.wheelSector.findFirst({ where: { wheel }, orderBy: { position: 'desc' } });
      if (!last) continue;
      await prisma.wheelSector.create({ data: { wheel, prizeId: nft.id, position: last.position + 1, visualWeight: 8, label: 'NFT Фламинго' } });
    }
  }

  await applyPremiumChances(prisma);
  await addAngelToWheels(prisma);
  await makeHarder(prisma);

  // 5. Пакеты прокрутов за Stars
  if ((await prisma.starPackage.count()) === 0) {
    await prisma.starPackage.createMany({
      data: [
        { title: '1 прокрут', spins: 1, bonusSpins: 0, priceStars: 10, sortOrder: 1 },
        { title: '5 прокрутов', spins: 5, bonusSpins: 0, priceStars: 50, sortOrder: 2 },
        { title: '10 прокрутов', spins: 10, bonusSpins: 0, priceStars: 100, sortOrder: 3 },
        { title: '50 прокрутов', spins: 50, bonusSpins: 0, priceStars: 500, sortOrder: 4 },
      ],
    });
  }

  // 6a. Базовые задания без звёзд: старые награды по умолчанию меняются на прокруты (если админ не менял).
  await prisma.task.updateMany({ where: { kind: 'DAILY', title: 'Ежедневный бонус', rewardCoins: 2, rewardSpins: 0 }, data: { rewardCoins: 0, rewardSpins: 1 } });
  await prisma.task.updateMany({ where: { kind: 'STREAK', title: 'Серия 7 дней', rewardCoins: 15, rewardSpins: 0 }, data: { rewardCoins: 0, rewardSpins: 3 } });

  // 6. Задания
  if ((await prisma.task.count()) === 0) {
    await prisma.task.createMany({
      data: [
        { kind: 'DAILY', title: 'Ежедневный бонус', description: 'Заходите каждый день', rewardSpins: 1, period: 'DAILY', sortOrder: 1 },
        { kind: 'INVITE', title: 'Пригласите 3 друзей', description: 'Друг должен пройти проверку и сделать прокрут', target: 3, rewardSpins: 3, sortOrder: 2 },
        { kind: 'STREAK', title: 'Серия 7 дней', description: 'Крутите колесо 7 дней подряд', target: 7, rewardSpins: 3, sortOrder: 3 },
        { kind: 'PURCHASE', title: 'Первая покупка', description: 'Купите любой пакет прокрутов', target: 1, rewardSpins: 2, sortOrder: 4 },
      ],
    });
  }

  // 7. Админы
  for (const [i, telegramId] of adminIds.entries()) {
    await prisma.adminUser.upsert({
      where: { telegramId },
      update: {},
      create: { telegramId, role: i === 0 ? 'OWNER' : 'ADMIN' },
    });
  }

  // 8. Запись подарочного аккаунта
  if ((await prisma.giftAccountSession.count()) === 0) {
    await prisma.giftAccountSession.create({ data: { status: 'DISCONNECTED' } });
  }

  await prisma.systemMeta.upsert({
    where: { key: 'seedVersion' },
    create: { key: 'seedVersion', value: '5' },
    update: { value: '5' },
  });
}

if (require.main === module) {
  const prisma = new PrismaClient();
  runSeed(prisma)
    .then(() => {
      process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level: 'info', context: 'Seed', msg: 'seed complete' }) + '\n');
    })
    .catch((err) => {
      process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), level: 'error', context: 'Seed', msg: String(err) }) + '\n');
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
