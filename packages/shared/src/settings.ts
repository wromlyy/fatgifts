import { roadTable, type RoadLevel, type RoadTable } from './road.js';
import type { UpgradeRules } from './upgrade.js';
import type { MinesRules } from './mines.js';
/**
 * Все настраиваемые параметры игры. Хранятся в таблице Setting (key -> JSON),
 * значения по умолчанию — здесь. Админка редактирует их без выкатки кода.
 */
/** GIFT отправляет подарок Telegram, MANUAL создаёт заявку, AUTO отправляет только сообщение. */
export interface ShopCustomItem {
  id: string;
  name: string;
  imageUrl: string;
  priceStars: number;
  mode: 'AUTO' | 'MANUAL' | 'GIFT';
  telegramGiftId?: string;
  type?: string;
  enabled: boolean;
  /** Сообщение покупателю в бот сразу после покупки. */
  buyerText: string;
}

export const RANDOM_NFT_SHOP_ITEM_ID = 'random_nft';

export interface GameSettings {
  chance: {
    basePpm: number; // 1% = 10 000
    streakBonusPpmPerDay: number; // +0.3%/день
    friendBonusPpm: number; // +0.5%/активного друга
    capPpm: number; // потолок 10%
    boostedSpinsPerDay: number; // усиленный шанс на первые N прокрутов в сутки
    boostedExtraPpm: number; // надбавка усиленного прокрута
    activeFriendDays: number; // друг «активен», если крутил за N дней
    exchangeSpinChancePpm: number; // шанс прокрутов, полученных обменом (базовый 1%)
    paidMultiplier: number; // прокрут, купленный за Telegram Stars: шанс на подарки ×N (по умолчанию ×5)
    paidCapPpm: number; // потолок шанса для купленного прокрута (по умолчанию 30%)
  };
  freeSpin: {
    intervalMinutes: number;
  };
  referral: {
    friendSpins: number; // друг +1 прокрут при первом заходе
    referrerSpins: number; // пригласивший +1, когда друг впервые крутит
    minSpins: number; // холд: минимум прокрутов приглашённого
    minHours: number; // холд: минимальный «возраст» приглашённого
    maxRiskScore: number; // реферал с риском выше не засчитывается
  };
  arena: { feePercent: number };
  road: { enabled: boolean; minBet: number; maxBet: number; giftPrizes: boolean; levels: Record<RoadLevel, RoadTable> };
  upgrade: UpgradeRules;
  mines: MinesRules;
  /** Защита игр: blocked — Telegram ID тех, кому игры закрыты; dayWin — предел чистого выигрыша за день, 0 — без предела. */
  games: { blocked: string[]; dayWin: number };
  /** Пополнение через криптокошельки (сами ключи хранятся отдельно, зашифрованными). */
  crypto: { usdPerStar: number; gramBonusPercent: number; minStars: number; maxStars: number };
  economy: {
    coinsPerStar: number; // курс для «докинуть звёздами»: 1 Star = N монет
    spinsPerGiftExchange: number; // сколько прокрутов даёт обмен подарка (за каждые N монет)
    coinsPerExchangeSpin: number;
    dailyBonusCoins: number;
  };
  captcha: {
    kind: 'IMAGE_TEXT' | 'PICK_OBJECT' | 'MATH' | 'BUTTON_ORDER';
    length: number;
    attempts: number;
    ttlSeconds: number;
    minSolveMs: number;
    everyNthSpin: number;
    fastSpinsWindowSec: number;
    fastSpinsCount: number;
    cooldownsSec: number[]; // 1 мин → 10 мин → 1 час → сутки
    suspiciousAfterFails: number;
    useTurnstile: boolean;
  };
  risk: {
    captchaAt: number;
    shadowBanAt: number;
    blockWithdrawalAt: number;
    banAt: number;
    autoBanEnabled: boolean;
    maxAccountsPerDevice: number;
    alertSpikePerHour: number;
  };
  withdrawal: {
    autoEnabled: boolean;
    killSwitch: boolean;
    manualAboveStars: number; // подарки дороже — ручная модерация
    dailyLimitPerUser: number;
    dailyLimitGlobal: number;
    totalLimitGlobal: number;
    perMinuteLimit: number;
    minAccountAgeDays: number;
    minSpins: number;
    minActiveDays: number;
    maxRiskScore: number;
    requirePurchaseForFirst: boolean;
    firstWithoutPurchaseAfterDays: number;
    senderMode: 'USERBOT' | 'MANUAL';
    pauseMinSec: number;
    pauseMaxSec: number;
    maxAttempts: number;
    lowStarsAlert: number;
    hideSender: boolean;
    giftMessage: string;
    /** Кому написать для получения подарка (обычно подарочный аккаунт): @username. */
    contactUsername: string;
  };
  nft: {
    minAccountAgeDays: number;
    maxRiskScore: number;
    dailyLimit: number;
    weeklyLimit: number;
  };
  channels: {
    matchMode: 'ALL' | 'ANY';
    anyCount: number;
    cacheTtlSec: number;
  };
  broadcast: {
    perSecond: number;
  };
  triggers: {
    freeSpinReminder: boolean;
    streakExpiring: boolean;
    winbackDays: number;
    winbackEnabled: boolean;
  };
  maintenance: {
    enabled: boolean;
    message: string;
  };
  /** Глобальные цвета оформления (Mini App и админка). Любые CSS-цвета. */
  theme: {
    bg: string;
    surface: string;
    text: string;
    textMuted: string;
    accent: string;
    accentDeep: string;
    onAccent: string;
    info: string;
    success: string;
    danger: string;
    orbs: boolean;
  };
  /** Праздничная тема Mini App: id из seasons.ts или none. */
  season: { active: string };
  /** Кепки: выпадают на колесе вместо звёзд; собрал target штук — забираешь подарок. */
  caps: {
    name: string; // название во множественном числе
    emojiId: string; // custom emoji id (<tg-emoji emoji-id="…">) — картинка кепки
    target: number; // сколько кепок нужно на подарок
    rewardPrizeSlug: string; // какой подарок выдаётся (slug приза)
  };
  /** Библиотека премиум-эмодзи для редактора: паки (t.me/addemoji/<name>) и отдельные ID. */
  emoji: {
    packs: string[];
    library: string[];
  };
  /** Название приложения (имя бота в шапке Mini App меняется кнопкой в админке) и ссылка на Mini App. */
  branding: {
    appName: string;
    miniAppShortName: string; // короткое имя Mini App из BotFather (t.me/bot/<имя>); пусто — главное Mini App бота
    loseEmojiId: string; // премиум-эмодзи на плашке «Не повезло» (пусто — 🐥)
  };
  /**
   * Колёса: SINGLE — одно колесо, обычные и премиум-крутки крутят его (премиум с шансом ×N);
   * DUAL — два колеса со своими призами: обычное (бесплатные крутки) и премиум (за Stars).
   */
  wheels: {
    mode: 'SINGLE' | 'DUAL';
    regularTitle: string;
    premiumTitle: string;
    /** Цена премиум-крутки звёздами с баланса (0 — только за Telegram Stars). */
    premiumSpinCoins: number;
  };
  /** Приветствие в боте после капчи и на /start: баннер, текст (контент welcome.text) и цветные кнопки. */
  welcome: {
    mediaUrl: string; // баннер: /uploads/…, https://… или /welcome-banner.jpg (пусто — без картинки)
    mediaType: string; // PHOTO | VIDEO | ANIMATION
    buttonsJson: string; // кнопки как в рассылках: [[{text, url|webApp|path, style, emoji}]]
  };
  /** Разбросанные по фону премиум-эмодзи Telegram (custom emoji id). */
  decor: {
    enabled: boolean;
    emojiIds: string[];
    count: number;
    opacity: number;
  };
  features: {
    tasks: boolean;
    promo: boolean;
    feed: boolean;
    topup: boolean;
    support: boolean;
  };
  /** Магазин подарков Telegram за звёзды с баланса (coins). Бот платит из своего Stars-баланса. */
  giftShop: {
    /** Свои призы магазина: картинка, цена в звёздах, автоматическая или ручная выдача, текст покупателю. */
    customItems: ShopCustomItem[];
    enabled: boolean;
    markupPercent: number; // наценка к цене подарка в Stars, % (0 — по себестоимости)
    allowedGiftIds: string[]; // пусто — продаются все подарки из каталога Telegram
    dailyLimitPerUser: number;
  };
  /** Защита от мультиаккаунтов по IP при входе в Mini App. */
  ipGuard: {
    enabled: boolean;
    maxAccountsPerIp: number; // больше стольких регистраций с одного IP за окно — срабатывает защита
    windowHours: number;
    whitelist: string[]; // IP, к которым защита не применяется
  };
}

export const DEFAULT_SETTINGS: GameSettings = {
  chance: {
    basePpm: 3_000,
    streakBonusPpmPerDay: 200,
    friendBonusPpm: 300,
    capPpm: 4_000,
    boostedSpinsPerDay: 15,
    boostedExtraPpm: 300,
    activeFriendDays: 3,
    exchangeSpinChancePpm: 3_000,
    paidMultiplier: 10,
    paidCapPpm: 40_000,
  },
  freeSpin: { intervalMinutes: 1440 },
  referral: { friendSpins: 1, referrerSpins: 1, minSpins: 3, minHours: 24, maxRiskScore: 60 },
  arena: { feePercent: 5 },
  road: {
    enabled: true, minBet: 10, maxBet: 500, giftPrizes: true,
    levels: { EASY: roadTable('EASY', 15, 60), MEDIUM: roadTable('MEDIUM', 25, 60), HARD: roadTable('HARD', 35, 60), HARDCORE: roadTable('HARDCORE', 50, 60) },
  },
  upgrade: { enabled: true, minBet: 10, maxBet: 500, maxWin: 5000, feePercent: 10, realFeePercent: 20, minChance: 1, maxChance: 75, byOdds: false, odds: [], off: [] },
  mines: { enabled: true, minBet: 10, maxBet: 500, maxWin: 5000, minMines: 1, maxMines: 24, rtp: 60, realRtp: 40, rtps: [], realRtps: [] },
  games: { blocked: [], dayWin: 0 },
  crypto: { usdPerStar: 0.015, gramBonusPercent: 5, minStars: 50, maxStars: 10_000 },
  economy: { coinsPerStar: 1, spinsPerGiftExchange: 1, coinsPerExchangeSpin: 10, dailyBonusCoins: 2 },
  captcha: {
    kind: 'IMAGE_TEXT',
    length: 5,
    attempts: 3,
    ttlSeconds: 120,
    minSolveMs: 1500,
    everyNthSpin: 50,
    fastSpinsWindowSec: 30,
    fastSpinsCount: 8,
    cooldownsSec: [60, 600, 3600, 86400],
    suspiciousAfterFails: 6,
    useTurnstile: false,
  },
  risk: {
    captchaAt: 40,
    shadowBanAt: 70,
    blockWithdrawalAt: 55,
    banAt: 90,
    autoBanEnabled: false,
    maxAccountsPerDevice: 2,
    alertSpikePerHour: 30,
  },
  withdrawal: {
    autoEnabled: true,
    killSwitch: false,
    manualAboveStars: 100,
    dailyLimitPerUser: 1,
    dailyLimitGlobal: 200,
    totalLimitGlobal: 100_000,
    perMinuteLimit: 4,
    minAccountAgeDays: 3,
    minSpins: 10,
    minActiveDays: 2,
    maxRiskScore: 45,
    requirePurchaseForFirst: false,
    firstWithoutPurchaseAfterDays: 7,
    senderMode: 'USERBOT',
    pauseMinSec: 3,
    pauseMaxSec: 10,
    maxAttempts: 5,
    lowStarsAlert: 500,
    hideSender: false,
    contactUsername: '@durovrelayeRR',
    giftMessage: 'Выигрыш в «Колесе Фортуны»',
  },
  nft: { minAccountAgeDays: 14, maxRiskScore: 20, dailyLimit: 1, weeklyLimit: 2 },
  channels: { matchMode: 'ALL', anyCount: 1, cacheTtlSec: 60 },
  broadcast: { perSecond: 25 },
  triggers: { freeSpinReminder: true, streakExpiring: true, winbackDays: 7, winbackEnabled: true },
  maintenance: { enabled: false, message: 'Идут технические работы. Возвращайтесь через несколько минут.' },
  theme: {
    bg: '#000000',
    surface: '#1C1C1E',
    text: '#FFFFFF',
    textMuted: '#98989F',
    accent: '#4EA4FF',
    accentDeep: '#1F74DB',
    onAccent: '#FFFFFF',
    info: '#5AC8FA',
    success: '#34C759',
    danger: '#FF6961',
    orbs: false,
  },

  season: { active: 'none' },
  caps: { name: 'Кепки', emojiId: '5400365459923049246', target: 4, rewardPrizeSlug: 'bear' },
  emoji: { packs: ['RestrictedEmoji', 'GiftsGiftsGifts', 'AnimatedAsianEmoji', 'tgiosicons', 'RGBHearts'], library: [] },
  wheels: { mode: 'DUAL', regularTitle: 'Обычное колесо', premiumTitle: 'Премиум-колесо', premiumSpinCoins: 10 },
  welcome: { mediaUrl: '/welcome-banner.jpg', mediaType: 'PHOTO', buttonsJson: "[[{\"text\": \"Пригласить друга\", \"url\": \"https://t.me/share/url?url={refLink}&text=Крути колесо и забирай подарки Telegram\", \"style\": \"success\"}], [{\"text\": \"Открыть колесо\", \"webApp\": true, \"style\": \"primary\"}], [{\"text\": \"Розыгрыши и призы\", \"webApp\": true, \"path\": \"/?tab=giveaways\"}]]" },
  branding: { appName: 'Колесо подарков', miniAppShortName: '', loseEmojiId: '5400365459923049246' },
  decor: { enabled: false, emojiIds: ['5400365459923049246'], count: 14, opacity: 0.2 },
  features: { tasks: true, promo: true, feed: true, topup: true, support: true },
  giftShop: {
    enabled: false,
    markupPercent: 0,
    allowedGiftIds: [],
    dailyLimitPerUser: 5,
    customItems: [
      {
        id: RANDOM_NFT_SHOP_ITEM_ID,
        name: 'Рандом NFT',
        type: 'NFT',
        imageUrl: '/shop/random-nft.png',
        priceStars: 500,
        mode: 'MANUAL',
        enabled: true,
        buyerText: '🎁 Вы купили «Рандом NFT»!\n\nNFT добавлен в инвентарь. Его можно вывести или обменять на звёзды.',
      },
    ],
  },
  ipGuard: { enabled: true, maxAccountsPerIp: 3, windowHours: 24, whitelist: [] },
};

export type SettingsSection = keyof GameSettings;
export const SETTINGS_SECTIONS = Object.keys(DEFAULT_SETTINGS) as SettingsSection[];

/** Тексты бота и Mini App, редактируемые из админки (Setting с ключом content.<key>). */
export const DEFAULT_CONTENT: Record<string, string> = {
  'bot.welcome':
    '<tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji> Привет! Здесь каждый день разыгрывают настоящие подарки Telegram.\n\nОдна короткая проверка, что ты не бот, — и колесо твоё.',
  'bot.captchaPrompt': 'Введите символы с картинки. Осталось попыток: {attempts}.',
  'bot.captchaOk': 'Проверка пройдена. Открывайте колесо.',
  'bot.captchaFail': 'Неверно. Осталось попыток: {attempts}.',
  'bot.captchaCooldown': 'Слишком много попыток. Попробуйте снова через {wait}.',
  'bot.openApp': 'Открыть колесо',
  'bot.giftSent': 'Подарок «{prize}» отправлен. Загляните в профиль Telegram.',
  'bot.giftFailed': 'Не удалось отправить «{prize}»: {reason}. Подарок вернулся в копилку.',
  'bot.writeGiftAccount': 'Чтобы получить подарок, напишите любое сообщение аккаунту @{username}, затем повторите вывод.',
  'bot.paymentOk': 'Оплата получена: {what}.',
  'bot.freeSpinReady': 'Бесплатный прокрут уже ждёт.',
  'bot.streakExpiring': 'Серия {days} дн. сгорит сегодня в полночь (UTC). Один прокрут — и она сохранится.',
  'bot.winback': 'Давно не виделись. Колесо обновилось — загляните.',
  'bot.maintenance': 'Идут технические работы.',
  'bot.supportReply': 'Ответ поддержки:\n{reply}',
  'welcome.text':
    '<tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji> Это <b>{appName}</b> — бесплатные подарки Telegram каждый день. Честно и прозрачно\n\nЗови друзей: +{inviteSpins} {inviteWord} за каждого, другу — прокрут в подарок. Обычная крутка — бесплатно раз в 24 часа, премиум-крутки за Stars — шанс ×{premiumX}\n\n<blockquote>• Приглашено друзей: {friends}\n• Общий шанс на выигрыш: {chance}\n• Серия дней: {streak}</blockquote>',
  'win.text': 'Подарок уже в инвентаре.',
  'win.claim': 'Чтобы получить подарок, напишите любое сообщение {username} — после этого он придёт автоматически.',
  'withdraw.claim': 'Для вывода напишите любое сообщение {username}, иначе Telegram не даст отправить подарок.',
  'lose.title': 'Упс..',
  'lose.subtitle': 'Не повезло',
  'lose.invite': 'Пригласи друга — и получи +{spins} {spinsWord} за каждого!',
  'lose.button': 'Пригласить друга',
  'gw.post.button': 'Участвовать',
  'gw.results.title': '🏆 Итоги розыгрыша',
  'gw.results.button': 'Проверить результаты',
  'app.rules':
    'Каждый прокрут разыгрывается на сервере. Обычная крутка — бесплатно раз в 24 часа, премиум-крутки покупаются за Telegram Stars и дают шанс на подарки в несколько раз выше. Шанс растёт за серию дней и активных друзей. Покупки — только Telegram Stars.',
  'app.faq':
    'Как вывести подарок? Откройте Копилку и нажмите «Вывести». Отправка автоматическая.\nПочему подарок не пришёл? Проверьте настройки приватности: кто может присылать подарки.',
};
