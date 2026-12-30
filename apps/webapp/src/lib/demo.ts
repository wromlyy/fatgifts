/**
 * Демо-режим: ответы API для запуска Mini App вне Telegram (браузер, превью дизайна).
 * Никаких реальных данных и платежей. В интерфейсе показывается метка «Демо».
 * Структуры совпадают с DTO из @fw/shared.
 */
import { arenaWinner, arenaPayout, THROW_MS, RESULT_MS, DEFAULT_SETTINGS, ROAD_LEVELS, roadPayout, roadPrizes, upgradeChance, upgradeProblem, MINES_CELLS, MINES_MAX, minesPayout, minesRtp, type MinesGame, type MinesState, type ArenaState, type UpgradeGame, type UpgradeState, type RoadGift, type RoadLevel, type RoadState, type TopupMethods } from '@fw/shared';
import type {
  ChannelGateDto,
  FeedItemDto,
  InventoryItemDto,
  MeDto,
  PrizeDto,
  ReferralInfoDto,
  SectorDto,
  SpinResultDto,
  StarPackageDto,
  TaskDto,
  WithdrawalDto,
  GiveawayDetailDto,
  GiveawayDto,
} from '@fw/shared';
import { ApiError } from './api';

// Настоящие подарки Telegram (картинки в public/prizes/*.webp).
const P = (slug: string, name: string, type: string, coinValue: number): PrizeDto => ({
  id: slug, slug, name, imageUrl: `./prizes/${slug === 'coins' ? 'star.svg' : slug === 'caps' ? 'cap.svg' : `${slug}.webp`}`, type, coinValue, priceStars: coinValue, withdrawable: type === 'REAL' || type === 'NFT',
});

const prizes = {
  heart: P('heart', 'Сердце', 'REAL', 15),
  bear: P('bear', 'Мишка', 'REAL', 15),
  gift: P('gift', 'Подарок', 'REAL', 25),
  rose: P('rose', 'Роза', 'REAL', 25),
  cake: P('cake', 'Торт', 'REAL', 50),
  bouquet: P('bouquet', 'Букет', 'REAL', 50),
  angel: P('angel', 'Мишка-ангел', 'REAL', 50),
  rocket: P('rocket', 'Ракета', 'REAL', 50),
  champagne: P('champagne', 'Шампанское', 'REAL', 50),
  cup: P('cup', 'Кубок', 'REAL', 100),
  ring: P('ring', 'Кольцо', 'REAL', 100),
  gem: P('gem', 'Алмаз', 'REAL', 100),
  coins: P('coins', 'Звёзды', 'COINS', 0),
  caps: P('caps', 'Кепка', 'CAPS', 0),
  empty: P('empty', 'Мимо', 'EMPTY', 0),
};

const order: [keyof typeof prizes, number][] = [
  ['bear', 10], ['empty', 10], ['caps', 10], ['rose', 10], ['empty', 10], ['rocket', 10], ['caps', 10], ['empty', 10], ['ring', 10], ['empty', 10], ['angel', 10],
];
const sectors: SectorDto[] = order.map(([slug, w], i) => ({ id: `s${i}`, position: i, visualWeight: w, label: prizes[slug].name, color: null, prize: prizes[slug] }));
const premiumOrder: (keyof typeof prizes)[] = ['gem', 'empty', 'caps', 'cup', 'empty', 'champagne', 'bouquet', 'empty', 'ring', 'caps', 'cake', 'empty', 'angel'];
const premiumSectors: SectorDto[] = premiumOrder.map((slug, i) => ({ id: `p${i}`, position: i, visualWeight: 10, label: prizes[slug].name, color: null, prize: prizes[slug] }));

const now = () => new Date();
const state = {
  spinsByKey: new Map<string, SpinResultDto>(),
  coins: 38,
  caps: 3,
  paid: 1,
  spins: 2,
  free: true,
  nextFree: null as string | null,
  totalSpins: 47,
  totalWins: 9,
  streak: 2,
  captchaDone: true,
  inventory: [
    { id: 'i1', status: 'OWNED', createdAt: new Date(Date.now() - 3600_000).toISOString(), prize: prizes.rose },
    { id: 'i2', status: 'OWNED', createdAt: new Date(Date.now() - 86400_000).toISOString(), prize: prizes.bear },
  ] as InventoryItemDto[],
  withdrawals: [
    { id: 'w1', status: 'RECEIVED', statusLabel: 'Получено', userMessage: null, createdAt: new Date(Date.now() - 5 * 86400_000).toISOString(), sentAt: new Date(Date.now() - 5 * 86400_000 + 60_000).toISOString(), prize: prizes.heart },
    { id: 'w2', status: 'SENT', statusLabel: 'Отправлено', userMessage: null, createdAt: new Date(Date.now() - 86400_000).toISOString(), sentAt: new Date(Date.now() - 86400_000 + 40_000).toISOString(), prize: prizes.bear },
  ] as WithdrawalDto[],
};

function me(): MeDto {
  const streakPpm = state.streak * 200;
  const friendsPpm = 1 * 300;
  const boostPpm = 300;
  const total = Math.min(4_000, 3_000 + streakPpm + friendsPpm + boostPpm);
  return {
    id: 'demo',
    telegramId: '0',
    username: 'guest',
    firstName: 'Гость',
    photoUrl: null,
    coins: state.coins,
    spinsBalance: state.spins + state.paid,
    paidSpins: state.paid,
    paidMultiplier: 10,
    freeSpinAvailable: state.free,
    nextFreeSpinAt: state.nextFree,
    serverTime: now().toISOString(),
    streakDays: state.streak,
    totalSpins: state.totalSpins,
    totalWins: state.totalWins,
    starsSpent: 85,
    createdAt: new Date(Date.now() - 12 * 86400_000).toISOString(),
    refLink: 'https://t.me/fortune_wheel_bot?startapp=ref_demo',
    captchaRequired: !state.captchaDone,
    chance: { basePpm: 3_000, streakPpm, friendsPpm, boostPpm, campaignPpm: 0, capPpm: 4_000, totalPpm: total, capped: false },
    boostedLeft: 14,
    activeFriends: 1,
    friendsTotal: 3,
    percentile: 72,
    maintenance: { enabled: false, message: '' },
    isAdmin: false,
    inviteReward: 1,
    ui: { appName: 'Колесо подарков', loseEmojiId: '', texts: {}, contactUsername: '@durovrelayeRR', premiumSpinCoins: 10, season: 'none' },
    caps: { count: state.caps, target: 4, name: 'Кепки', iconUrl: './prizes/cap.svg', reward: prizes.bear },
    collectibles: [{ id: 'caps', name: 'Кепки', emojiId: null, iconUrl: './prizes/cap.svg', count: state.caps, target: 4, reward: prizes.bear }],
  };
}

const pz = (placeFrom: number, placeTo: number, prize: PrizeDto | null, customName: string | null = null) => ({ placeFrom, placeTo, prize, coins: 0, customName, customEmojiId: null, name: customName ?? prize?.name ?? 'Приз' });

// Демо-розыгрыши: активный бесплатный, со взносом и завершённый (игрок — победитель).
const now2 = Date.now();
const gwBase = (id: string, title: string, over: Partial<GiveawayDto>): GiveawayDto => ({
  id, title, description: '<b>Разыгрываем подарки Telegram!</b> 🎁\nПобедителей выберем случайно — итоги придут сообщением от бота.\n\nСекретное слово: <tg-spoiler>удача</tg-spoiler>. Подробности — в <a href="https://t.me/telegram">канале</a>.',
  mediaUrl: null, mediaType: null, status: 'ACTIVE', startsAt: new Date(now2 - 86400_000).toISOString(), endsAt: new Date(now2 + 2 * 86400_000 + 52_620_000).toISOString(),
  finishMode: 'DATE', maxParticipants: null, winnersCount: 1, conditions: { fee: null, channels: [], inviteFriends: 0, spins: 0, captcha: true, minAgeDays: 0 },
  prizes: [pz(1, 1, prizes.cup)], entriesCount: 1284, pinned: false, seedHash: '9f2c'.repeat(16),
  finishedAt: null, serverTime: new Date().toISOString(), joined: false, ticket: null, myPlace: null, ...over,
});

const giveaways: GiveawayDto[] = [
  gwBase('g1', 'Неделя роз: 10 роз и букет', {
    conditions: { fee: null, channels: [{ chatId: '@fortune_news', title: 'Новости', link: 'https://t.me/fortune_news' }], inviteFriends: 0, spins: 0, captcha: true, minAgeDays: 0 },
    prizes: [pz(1, 10, prizes.rose), pz(11, 11, prizes.bouquet)],
    winnersCount: 11,
  }),
  gwBase('g2', 'Кубок за взнос', {
    conditions: { fee: { amount: 25, currency: 'COINS' }, channels: [], inviteFriends: 1, spins: 0, captcha: true, minAgeDays: 0 },
    prizes: [pz(1, 3, prizes.cup)], winnersCount: 3, entriesCount: 318, joined: true, ticket: 42,
  }),
  gwBase('g3', 'Алмаз для активных', {
    conditions: { fee: null, channels: [], inviteFriends: 0, spins: 10, captcha: true, minAgeDays: 0 },
    prizes: [pz(1, 1, prizes.gem)], entriesCount: 96,
  }),
  gwBase('g4', 'Шампанское на Новый год', {
    status: 'SCHEDULED', startsAt: new Date(now2 + 5 * 86400_000).toISOString(), endsAt: new Date(now2 + 12 * 86400_000).toISOString(),
    prizes: [pz(1, 1, prizes.champagne)], entriesCount: 0,
  }),
  gwBase('g5', 'Большой розыгрыш: кольцо и кубки', {
    status: 'FINISHED', finishedAt: new Date(now2 - 3600_000).toISOString(), endsAt: new Date(now2 - 3600_000).toISOString(),
    prizes: [pz(1, 1, null, 'Telegram Premium на год'), pz(2, 2, prizes.ring), pz(3, 4, prizes.cup)],
    winnersCount: 4, joined: true, ticket: 17, myPlace: 2,
  }),
];

function gwDetail(g: GiveawayDto): GiveawayDetailDto {
  const checks = g.joined || g.status !== 'ACTIVE' ? [] : [
    { key: 'captcha' as const, title: 'Пройти проверку «я не бот»', done: true },
    ...g.conditions.channels.map((c) => ({ key: 'channel' as const, title: `Подписаться на ${c.title}`, done: false, link: c.link })),
    ...(g.conditions.inviteFriends ? [{ key: 'friends' as const, title: `Пригласить друзей: ${g.conditions.inviteFriends}`, done: true, progress: 1, target: g.conditions.inviteFriends }] : []),
    ...(g.conditions.spins ? [{ key: 'spins' as const, title: `Сделать прокрутов: ${g.conditions.spins}`, done: false, progress: 6, target: g.conditions.spins }] : []),
    ...(g.conditions.fee ? [{ key: 'fee' as const, title: `Взнос ${g.conditions.fee.amount}`, done: false }] : []),
  ];
  return {
    ...g,
    checks,
    ready: checks.filter((c) => c.key !== 'fee').every((c) => c.done),
    winners: g.status === 'FINISHED' ? [
      { place: 1, maskedName: 'ol•••ga', prize: null, coins: 0, customName: 'Telegram Premium на год', customEmojiId: null, me: false },
      { place: 2, maskedName: 'Вы', prize: prizes.ring, coins: 0, customName: null, customEmojiId: null, me: true },
      { place: 3, maskedName: 'de•••ov', prize: prizes.cup, coins: 0, customName: null, customEmojiId: null, me: false },
      { place: 4, maskedName: 'ки•••ра', prize: prizes.cup, coins: 0, customName: null, customEmojiId: null, me: false },
    ] : [],
    seed: g.status === 'FINISHED' ? 'a1b2'.repeat(16) : null,
  };
}

const names = ['al•••na', 'ma•••im', 'ки•••ра', 'de•••ov', 'ol•••ga', 'ар•••ём', 'vi•••ka', 'се•••ей'];
const feed: FeedItemDto[] = Array.from({ length: 14 }, (_, i) => {
  const pool = [prizes.bear, prizes.rose, prizes.heart, prizes.rocket, prizes.bear, prizes.rose, prizes.ring, prizes.cake];
  return { id: `f${i}`, maskedName: names[i % names.length], prize: pool[i % pool.length], createdAt: new Date(Date.now() - (i * 7 + 2) * 60_000).toISOString() };
});

const packages: StarPackageDto[] = [
  { id: 'p1', title: '1 прокрут', spins: 1, bonusSpins: 0, coins: 0, priceStars: 10, badge: null, isPromo: false },
  { id: 'p2', title: '5 прокрутов', spins: 5, bonusSpins: 0, coins: 0, priceStars: 50, badge: null, isPromo: false },
  { id: 'p3', title: '10 прокрутов', spins: 10, bonusSpins: 0, coins: 0, priceStars: 100, badge: null, isPromo: false },
  { id: 'p4', title: '50 прокрутов', spins: 50, bonusSpins: 0, coins: 0, priceStars: 500, badge: null, isPromo: false },
];

const tasks: TaskDto[] = [
  { id: 't1', kind: 'DAILY', title: 'Ежедневный бонус', description: 'Заходите каждый день', url: null, rewardCoins: 0, rewardSpins: 1, progress: 1, target: 1, done: false, claimable: true },
  { id: 't2', kind: 'SUBSCRIBE', title: 'Подписка на канал партнёра', description: 'Новости и розыгрыши', url: 'https://t.me/telegram', rewardCoins: 0, rewardSpins: 1, progress: 0, target: 1, done: false, claimable: false },
  { id: 't3', kind: 'INVITE', title: 'Пригласите 3 друзей', description: 'Друг должен пройти проверку и сделать прокрут', url: null, rewardCoins: 0, rewardSpins: 3, progress: 1, target: 3, done: false, claimable: false },
  { id: 't4', kind: 'STREAK', title: 'Серия 7 дней', description: 'Крутите колесо 7 дней подряд', url: null, rewardCoins: 0, rewardSpins: 3, progress: 2, target: 7, done: false, claimable: false },
];

function pickSector(): SectorDto {
  // Демо: только визуальный розыгрыш, без связи с реальными шансами сервера.
  const r = Math.random();
  const slug = r < 0.1 ? 'bear' : r < 0.17 ? 'rose' : r < 0.19 ? 'rocket' : r < 0.21 ? 'angel' : r < 0.23 ? 'ring' : r < 0.5 ? 'caps' : 'empty';
  const options = sectors.filter((s) => s.prize.slug === slug);
  return options[Math.floor(Math.random() * options.length)];
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function demoFetch<T>(method: string, path: string, body?: unknown): Promise<T> {
  await wait(method === 'GET' ? 220 : 320);
  const b = (body ?? {}) as Record<string, string>;
  const route = `${method} ${path.split('?')[0]}`;
  const out = (v: unknown) => v as T;

  switch (route) {
    case 'GET /arena': return out(demoArena());
    case 'POST /arena/bet': return out(demoArena(b));
    case 'GET /payments/methods':
      return out({ providers: ['xrocket', 'wallet'], usdPerStar: 0.015, gramBonusPercent: 5, minStars: 50, maxStars: 10_000, coinsPerStar: 1 } satisfies TopupMethods);
    case 'GET /mines': return out(minesView());
    case 'POST /mines/start': case 'POST /mines/open': case 'POST /mines/cash': return out(demoMines(path.split('/').pop()!, body as Record<string, unknown>));
    case 'GET /upgrade': return out(upgradeView());
    case 'POST /upgrade/play': return out(demoUpgrade(body as Record<string, unknown>));
    case 'GET /road': return out(roadView());
    case 'POST /road/start':
    case 'POST /road/step':
    case 'POST /road/cash': return out(demoRoad(path, b));
    case 'POST /auth/telegram':
      return out({ token: 'demo', me: me(), deviceHash: null });
    case 'GET /auth/me':
      return out(me());
    case 'GET /wheel':
      return out({
        sectors,
        premiumSectors,
        wheels: { mode: 'DUAL', regularTitle: 'Обычное колесо', premiumTitle: 'Премиум-колесо' },
        packages,
        banners: [{ id: 'c1', title: 'Неделя роз', description: 'Шанс на подарки ×1.5 до воскресенья', bannerUrl: null, link: null, endsAt: new Date(Date.now() + 3 * 86400_000).toISOString() }],
        rules: 'Каждый прокрут разыгрывается на сервере. Ультра-редкий приз выпадает крайне редко, бонусы на него не действуют.',
      });
    case 'POST /spin': {
      // Идемпотентность как на сервере: повтор с тем же ключом не создаёт второй выигрыш.
      const prev = state.spinsByKey.get(b.key);
      if (prev) return out(prev);
      const mode = (b as { mode?: string }).mode;
      if (mode === 'premium') {
        if (state.paid > 0) state.paid--;
        else if (state.coins >= 10) state.coins -= 10;
        else throw new ApiError(400, 'NO_PREMIUM', 'Нужно 10 звёзд на балансе или премиум-крутки за Telegram Stars');
      } else {
        if (!state.free && state.spins <= 0) throw new ApiError(400, 'NO_SPINS', 'Нет доступных прокрутов');
        if (state.free) {
          state.free = false;
          state.nextFree = new Date(Date.now() + 24 * 3600_000).toISOString();
        } else state.spins--;
      }
      const s = mode === 'premium' ? premiumSectors[Math.floor(Math.random() * premiumSectors.length)] : pickSector();
      state.totalSpins++;
      let inventoryItemId: string | null = null;
      let coinsAwarded = 0;
      if (s.prize.type === 'REAL') {
        inventoryItemId = `i${Date.now()}`;
        state.inventory.unshift({ id: inventoryItemId, status: 'OWNED', createdAt: now().toISOString(), prize: s.prize });
        state.totalWins++;
      } else if (s.prize.type === 'CAPS') {
        state.caps += 1;
        state.totalWins++;
      }
      const result: SpinResultDto = { spinId: `sp${Date.now()}`, sectorId: s.id, prize: s.prize, coinsAwarded, capsAwarded: s.prize.type === 'CAPS' ? 1 : 0, collectibleId: s.prize.type === 'CAPS' ? 'caps' : null, wheel: mode === 'premium' ? 'PREMIUM' : 'REGULAR', inventoryItemId, me: me() };
      if (b.key) state.spinsByKey.set(b.key, result);
      return out(result);
    }
    case 'GET /giveaways':
      return out(giveaways);
    case 'GET /inventory':
      return out({ coins: state.coins, items: state.inventory.filter((i) => i.status === 'OWNED' || i.status === 'WITHDRAWING'), catalog: [prizes.bear, prizes.heart, prizes.rose, prizes.cake, prizes.angel, prizes.ring], coinsPerStar: 1, coinsPerExchangeSpin: 10 });
    case 'GET /referrals':
      return out({ refLink: me().refLink, invited: 3, active: 1, pending: 1, weekTop: [{ maskedName: 'ma•••im', count: 12 }, { maskedName: 'ol•••ga', count: 9 }, { maskedName: 'ки•••ра', count: 7 }, { maskedName: 'de•••ov', count: 4 }], chance: me().chance, boostedLeft: 14, boostedPerDay: 15 } satisfies ReferralInfoDto);
    case 'GET /tasks':
      return out(tasks);
    case 'GET /profile':
      return out({ me: me(), withdrawals: state.withdrawals, giftWins: state.totalWins });
    case 'GET /gift-shop':
      return out({ enabled: true, balance: state.coins, items: [{ id: 'item_random_nft', type: 'NFT', mode: 'MANUAL', name: 'Рандом NFT', imageUrl: '/shop/random-nft.png', price: 500 }], gifts: [{ id: 'demo1', emoji: '🧸', price: 15, remaining: null }, { id: 'demo2', emoji: '💝', price: 15, remaining: null }, { id: 'demo3', emoji: '🚀', price: 50, remaining: 1200 }], history: [] });
    case 'POST /gift-shop/buy': {
      if (b.giftId === 'item_random_nft') {
        const price = 500;
        if (state.coins < price) throw new ApiError(400, 'NOT_ENOUGH_COINS', 'Недостаточно звёзд');
        state.coins -= price;
        state.inventory.unshift({
          id: `nft${Date.now()}`, status: 'OWNED', createdAt: now().toISOString(),
          prize: { ...P('random_nft', 'Рандом NFT', 'NFT', price), imageUrl: '/shop/random-nft.png' },
        });
        return out({ id: 'demo', giftId: b.giftId, priceStars: price, status: 'INVENTORY' });
      }
      return out({ id: 'demo', giftId: b.giftId, priceStars: 15, status: 'SENT', createdAt: new Date().toISOString() });
    }
    case 'GET /feed':
      return out(feed);
    case 'GET /support':
      return out([]);
    case 'POST /support':
      return out({ id: 'tk1' });
    case 'POST /promo':
      throw new ApiError(404, 'NOT_FOUND', 'Промокод не найден');
    case 'POST /caps/claim': {
      if (state.caps < 4) throw new ApiError(403, 'NOT_ALLOWED', 'Нужно собрать 4 — кепки выпадают на колесе');
      state.caps -= 4;
      const itemId = `i${Date.now()}`;
      state.inventory.unshift({ id: itemId, status: 'OWNED', createdAt: now().toISOString(), prize: prizes.bear });
      return out({ itemId, duplicate: false, prize: prizes.bear, me: me() });
    }
    case 'POST /inventory/purchase':
    case 'POST /payments/invoice':
    case 'POST /payments/balance':
    case 'POST /payments/crypto':
    case 'POST /inventory/topup':
      throw new ApiError(503, 'DEMO', 'Оплата доступна только внутри Telegram');
    case 'POST /inventory/buy': {
      const p = Object.values(prizes).find((x) => x.id === b.prizeId);
      if (!p || state.coins < p.coinValue) throw new ApiError(403, 'NOT_ALLOWED', 'Недостаточно звёзд');
      state.coins -= p.coinValue;
      state.inventory.unshift({ id: `i${Date.now()}`, status: 'OWNED', createdAt: now().toISOString(), prize: p });
      return out({ itemId: 'x' });
    }
    case 'POST /captcha/challenge':
      return out({ token: 'demo-token', kind: 'MATH', question: 'Решите пример', image: '', attemptsLeft: 3, expiresAt: new Date(Date.now() + 120_000).toISOString() });
    case 'POST /captcha/verify':
      state.captchaDone = true;
      return out({ ok: true, me: me() });
    case 'GET /channels/gate':
    case 'POST /channels/check':
      return out({ ok: true, mode: 'SPIN', matchMode: 'ALL', need: 0, channels: [] } satisfies ChannelGateDto);
  }

  const gw = /^(GET|POST) \/giveaways\/([^/]+)(\/join)?$/.exec(route);
  if (gw) {
    const g = giveaways.find((x) => x.id === gw[2]);
    if (!g) throw new ApiError(404, 'NOT_FOUND', 'Розыгрыш не найден');
    if (!gw[3]) return out(gwDetail(g));
    const d = gwDetail(g);
    if (!d.ready) throw new ApiError(403, 'CONDITIONS', `Осталось: ${d.checks.filter((c) => c.key !== 'fee' && !c.done).map((c) => c.title.toLowerCase()).join(', ')}`);
    if (g.conditions.fee?.currency === 'COINS') {
      if (state.coins < g.conditions.fee.amount) throw new ApiError(403, 'NOT_ALLOWED', 'Недостаточно звёзд');
      state.coins -= g.conditions.fee.amount;
    }
    g.joined = true;
    g.ticket = g.entriesCount + 1;
    g.entriesCount++;
    return out({ joined: true, ticket: g.ticket, invoice: null, giveaway: gwDetail(g) });
  }

  const m = /^POST \/inventory\/([^/]+)\/(exchange-coins|withdraw)$/.exec(route);
  if (m) {
    const item = state.inventory.find((i) => i.id === m[1]);
    if (!item) throw new ApiError(404, 'NOT_FOUND', 'Подарок не найден');
    if (m[2] === 'exchange-coins') {
      item.status = 'EXCHANGED_COINS';
      state.coins += item.prize.coinValue;
      return out({ coins: item.prize.coinValue });
    }
    item.status = 'WITHDRAWING';
    const w: WithdrawalDto = { id: `w${Date.now()}`, status: 'PROCESSING', statusLabel: 'В обработке', userMessage: null, createdAt: now().toISOString(), sentAt: null, prize: item.prize };
    state.withdrawals.unshift(w);
    return out(w);
  }
  if (/^POST \/tasks\/[^/]+\/claim$/.test(route)) {
    const t = tasks.find((x) => route.includes(`/${x.id}/`));
    if (!t?.claimable) throw new ApiError(403, 'NOT_ALLOWED', 'Задание ещё не выполнено');
    t.done = true;
    t.claimable = false;
    state.coins += t.rewardCoins;
    return out({ coins: t.rewardCoins, spins: t.rewardSpins });
  }
  throw new ApiError(404, 'NOT_FOUND', `demo: ${route}`);
}

let arena: ArenaState | undefined;
const demoKeys = new Set<string>();
function demoArena(bet?: Record<string, string>) {
  const now = Date.now();
  if (arena && now >= arena.closes) {
    const total = arena.players.reduce((n,p) => n+p.stake,0);
    arena.winner ??= arenaWinner(arena.players, Math.floor(Math.random()*total));
    if (now >= arena.closes+THROW_MS && arena.history[0]?.id !== arena.id) {
      const winner = arena.players[arena.winner];
      const payout = arenaPayout(total,arena.fee);
      if (winner.mine) state.coins += payout;
      arena.history.unshift({ id: arena.id, name: winner.name, payout });
    }
  }
  if (!arena || now >= arena.closes+THROW_MS+RESULT_MS) {
    demoKeys.clear();
    arena = { now, id: (arena?.id ?? 0)+1, closes: now+20000, fee: 5, winner: null,
      history: arena?.history.slice(0,10) ?? [],
      players: ['Мира','Тимур','Саша','Кира','Лис','Илья','Алина','Олег','Юля','Даня'].map((name,i) =>
        ({ name, stake: [63,210,35,100,50,24,80,40,55,70][i], photo: null, mine: false })) };
  }
  if (bet && !demoKeys.has(bet.key)) {
    const amount = Number(bet.amount);
    if (now >= arena.closes || Number(bet.id) !== arena.id) throw new Error('closed');
    if (bet.gift) {
      const i = state.inventory.findIndex(item => item.id === bet.gift && item.status === 'OWNED' && item.prize.coinValue === amount);
      if (i < 0) throw new Error('gift');
      state.inventory.splice(i,1);
    } else {
      if (state.coins < amount) throw new Error('balance');
      state.coins -= amount;
    }
    const mine = arena.players.find(p => p.mine);
    if (mine) mine.stake += amount;
    else arena.players.push({ name: 'Вы', stake: amount, mine: true, photo: null });
    demoKeys.add(bet.key);
  }
  return structuredClone({ ...arena, now });
}

const roadGift = (p: PrizeDto): RoadGift => ({ id: p.id, slug: p.slug, name: p.name, imageUrl: p.imageUrl, value: p.coinValue });
const roadGifts = Object.values(prizes).filter((p) => p.type === 'REAL').map(roadGift).sort((a, b) => a.value - b.value);
const demoLevels = DEFAULT_SETTINGS.road.levels;
const demoMults = Object.fromEntries((Object.keys(ROAD_LEVELS) as RoadLevel[]).map((id) => [id, demoLevels[id].mults])) as RoadState['mults'];
const road: Pick<RoadState, 'game' | 'history'> = { game: null, history: [] };
const roadView = (): RoadState => structuredClone({ ...road, enabled: true, mults: demoMults, minBet: 10, maxBet: 500, coins: state.coins, gifts: roadGifts });
function demoRoad(path: string, b: Record<string, string>) {
  const g = road.game;
  if (path === '/road/start') {
    const amount = Number(b.amount);
    const i = b.gift ? state.inventory.findIndex((x) => x.id === b.gift && x.status === 'OWNED' && x.prize.coinValue === amount) : -1;
    if ((b.gift ? i < 0 : state.coins < amount) || g?.status === 'ACTIVE') throw new ApiError(400, 'VALIDATION', 'Ставка недоступна');
    const stake = b.gift ? roadGift(state.inventory.splice(i, 1)[0].prize) : undefined;
    if (!stake) state.coins -= amount;
    const level = b.level as RoadLevel;
    road.game = { id: b.key, level, amount, mults: demoMults[level], steps: 0, status: 'ACTIVE', payout: 0, stake, prizes: roadPrizes(amount, demoMults[level], roadGifts), hash: 'демо' };
    return roadView();
  }
  if (!g || g.status !== 'ACTIVE') return roadView();
  if (path === '/road/step') {
    if (Math.random() < demoLevels[g.level].hits[g.steps] / 100) g.status = 'LOST';
    else if (++g.steps === ROAD_LEVELS[g.level].lanes) g.status = 'WON';
  } else g.status = 'WON';
  if (g.status === 'ACTIVE') return roadView();
  const mult = g.status === 'WON' ? g.mults[g.steps - 1] : 0;
  g.payout = roadPayout(g.amount, mult);
  const gift = g.status === 'WON' ? g.prizes[g.steps - 1] : null;
  if (g.status === 'WON') g.won = { gift, coins: g.payout - (gift?.value ?? 0) };
  state.coins += g.won?.coins ?? 0;
  const prize = gift && Object.values(prizes).find((p) => p.id === gift.id);
  if (prize) state.inventory.unshift({ id: `road-${g.id}`, status: 'OWNED', createdAt: new Date().toISOString(), prize });
  road.history = [{ id: g.id, level: g.level, amount: g.amount, mult, payout: g.payout, gift: gift?.name }, ...road.history].slice(0, 20);
  return roadView();
}

const upgrade: Pick<UpgradeState, 'last' | 'history'> = { last: null, history: [] };
const upgradeView = (): UpgradeState => structuredClone({ ...DEFAULT_SETTINGS.upgrade, ...upgrade, coins: state.coins, gifts: roadGifts, hash: 'демо' });
function demoUpgrade(b: Record<string, unknown>) {
  const [stake, value, id] = [Number(b.stake), Number(b.value), String(b.key)];
  const i = b.gift ? state.inventory.findIndex((x) => x.id === b.gift && x.status === 'OWNED' && x.prize.coinValue === stake) : -1;
  const problem = upgradeProblem(stake, value, DEFAULT_SETTINGS.upgrade) ?? ((b.gift ? i < 0 : state.coins < stake) ? 'Ставка недоступна' : null);
  if (problem) throw new ApiError(400, 'VALIDATION', problem);
  const stakeGift = b.gift ? roadGift(state.inventory.splice(i, 1)[0].prize) : undefined;
  if (!stakeGift) state.coins -= stake;
  const target = roadGifts.find((g) => g.id === b.target);
  const chance = upgradeChance(stake, value, DEFAULT_SETTINGS.upgrade);
  const roll = Math.floor(Math.random() * 10_000);
  const game: UpgradeGame = { id, stake, stakeGift, value, target, chance, roll, won: roll < chance, hash: 'демо', seed: 'демо' };
  const prize = target && Object.values(prizes).find((p) => p.id === target.id);
  if (game.won && prize) state.inventory.unshift({ id: `upgrade-${id}`, status: 'OWNED', createdAt: new Date().toISOString(), prize });
  else if (game.won) state.coins += value;
  upgrade.last = game;
  upgrade.history = [{ id, stake, value, chance, won: game.won, stakeGift: stakeGift?.name, target: target?.name }, ...upgrade.history].slice(0, 20);
  return upgradeView();
}

const mines: { game: (MinesGame & { field: number[] }) | null; history: MinesState['history'] } = { game: null, history: [] };
const minesView = (): MinesState => {
  const rules = DEFAULT_SETTINGS.mines;
  const game = mines.game && (mines.game.status === 'ACTIVE' ? { ...mines.game, field: undefined } : mines.game);
  return structuredClone({ ...rules, rtps: Array.from({ length: MINES_MAX }, (_, i) => minesRtp(i + 1, rules)), coins: state.coins, history: mines.history, game });
};
function demoMines(action: string, b: Record<string, unknown>) {
  const rules = DEFAULT_SETTINGS.mines;
  if (action === 'start') {
    const amount = Number(b.amount);
    const i = b.gift ? state.inventory.findIndex((x) => x.id === b.gift && x.status === 'OWNED' && x.prize.coinValue === amount) : -1;
    if (b.gift ? i < 0 : state.coins < amount) throw new ApiError(400, 'VALIDATION', 'Ставка недоступна');
    const stake = b.gift ? roadGift(state.inventory.splice(i, 1)[0].prize) : undefined;
    if (!stake) state.coins -= amount;
    const field = Array.from({ length: MINES_CELLS }, (_, c) => [Math.random(), c]).sort((x, y) => x[0] - y[0]).slice(0, Number(b.mines)).map((x) => x[1]);
    mines.game = { id: String(b.key), mines: Number(b.mines), amount, rtp: minesRtp(Number(b.mines), rules), maxWin: rules.maxWin, opened: [], status: 'ACTIVE', payout: 0, stake, field, seed: 'демо', hash: 'демо' };
    return minesView();
  }
  const g = mines.game;
  if (!g || g.status !== 'ACTIVE') return minesView();
  if (action === 'open') {
    g.opened.push(Number(b.cell));
    if (g.field.includes(Number(b.cell))) g.status = 'LOST';
  }
  const payout = minesPayout(g, g.opened.length);
  if (g.status === 'ACTIVE' && (action === 'cash' || g.opened.length === MINES_CELLS - g.mines || payout >= g.maxWin)) {
    g.status = 'WON';
    g.payout = payout;
    state.coins += payout;
  }
  if (g.status !== 'ACTIVE') mines.history = [{ id: g.id, mines: g.mines, opened: g.opened.length - (g.status === 'LOST' ? 1 : 0), amount: g.amount, payout: g.payout, stake: g.stake?.name }, ...mines.history].slice(0, 20);
  return minesView();
}
