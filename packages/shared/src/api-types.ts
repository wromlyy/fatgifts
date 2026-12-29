/** Контракты REST API между apps/api и apps/webapp / apps/admin. */
import type { ChanceBreakdown } from './chance.js';

export interface PrizeDto {
  id: string;
  slug: string;
  name: string;
  imageUrl: string;
  type: string;
  coinValue: number;
  /** Цена в магазине, Telegram Stars (реальная цена подарка). */
  priceStars: number;
  withdrawable: boolean;
  telegramGiftId?: string | null;
  /** NFT по ссылке t.me/nft: характеристики для карточки приза (null у обычных призов). */
  nft?: { url: string | null; model: NftAttrDto | null; backdrop: NftAttrDto | null; symbol: NftAttrDto | null; issued: string | null } | null;
}

export interface NftAttrDto {
  name: string;
  /** Редкость, % (null — неизвестна). */
  rarity: number | null;
}

export interface CollectibleDto {
  id: string;
  name: string;
  emojiId: string | null;
  iconUrl: string;
  count: number;
  target: number;
  reward: PrizeDto | null;
}

export interface SectorDto {
  id: string;
  position: number;
  visualWeight: number;
  label: string;
  color: string | null;
  prize: PrizeDto;
}

export interface MeDto {
  id: string;
  telegramId: string;
  username: string | null;
  firstName: string | null;
  photoUrl: string | null;
  coins: number;
  spinsBalance: number;
  /** Из них куплено за Telegram Stars — у таких прокрутов шанс на подарки выше (×paidMultiplier). */
  paidSpins: number;
  paidMultiplier: number;
  freeSpinAvailable: boolean;
  nextFreeSpinAt: string | null;
  serverTime: string;
  streakDays: number;
  totalSpins: number;
  totalWins: number;
  starsSpent: number;
  createdAt: string;
  refLink: string;
  captchaRequired: boolean;
  chance: ChanceBreakdown;
  boostedLeft: number;
  activeFriends: number;
  friendsTotal: number;
  percentile: number;
  maintenance: { enabled: boolean; message: string };
  /** Игрок — администратор: в профиле показывается вход в админ-панель. */
  isAdmin: boolean;
  /** Кепки: сколько собрано, сколько нужно и что дают. */
  caps: { count: number; target: number; name: string; iconUrl: string; reward: PrizeDto | null };
  /** Все коллекции (кепки и созданные админом): сколько собрано и что дают. */
  collectibles: CollectibleDto[];
  /** Сколько прокрутов получает пригласивший за каждого друга. */
  inviteReward: number;
  /** Тексты и оформление из админки (название приложения, плашка проигрыша). */
  ui: { appName: string; loseEmojiId: string; texts: Record<string, string>; contactUsername: string; premiumSpinCoins: number; /** Праздничная тема (id из seasons.ts или none). */ season: string };
}

export interface AuthResponse {
  token: string;
  me: MeDto;
}

export interface SpinResultDto {
  spinId: string;
  sectorId: string;
  prize: PrizeDto;
  coinsAwarded: number;
  capsAwarded: number;
  /** Какая коллекция пополнилась (для CAPS-призов). */
  collectibleId: string | null;
  /** Какое колесо крутилось (для анимации нужного колеса). */
  wheel: 'REGULAR' | 'PREMIUM';
  inventoryItemId: string | null;
  me: MeDto;
}

export interface InventoryItemDto {
  id: string;
  status: string;
  createdAt: string;
  prize: PrizeDto;
}

export interface WithdrawalDto {
  id: string;
  status: string;
  statusLabel: string;
  userMessage: string | null;
  createdAt: string;
  sentAt: string | null;
  prize: PrizeDto;
}

export interface FeedItemDto {
  id: string;
  maskedName: string;
  prize: PrizeDto;
  createdAt: string;
}

export interface StarPackageDto {
  id: string;
  title: string;
  spins: number;
  bonusSpins: number;
  coins: number;
  priceStars: number;
  badge: string | null;
  isPromo: boolean;
}

export interface ChannelDto {
  id: string;
  title: string;
  link: string | null;
  isMember: boolean;
  rewardCoins: number;
  rewardSpins: number;
}

export interface ChannelGateDto {
  ok: boolean;
  mode: string;
  matchMode: 'ALL' | 'ANY';
  need: number;
  channels: ChannelDto[];
}

export interface TaskDto {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  url: string | null;
  rewardCoins: number;
  rewardSpins: number;
  progress: number;
  target: number;
  done: boolean;
  claimable: boolean;
}

export interface ReferralInfoDto {
  refLink: string;
  invited: number;
  active: number;
  pending: number;
  weekTop: { maskedName: string; count: number }[];
  chance: ChanceBreakdown;
  boostedLeft: number;
  boostedPerDay: number;
}

export interface CaptchaChallengeDto {
  token: string;
  kind: string;
  image?: string; // svg data
  question?: string;
  options?: { id: string; image: string; label: string }[];
  buttons?: { id: string; label: string }[];
  attemptsLeft: number;
  expiresAt: string;
  turnstileSiteKey?: string;
}

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
}

/** Машиночитаемые коды ошибок — фронт по ним показывает нужный экран. */
export const ErrorCode = {
  CAPTCHA_REQUIRED: 'CAPTCHA_REQUIRED',
  CHANNELS_REQUIRED: 'CHANNELS_REQUIRED',
  NO_SPINS: 'NO_SPINS',
  BANNED: 'BANNED',
  MAINTENANCE: 'MAINTENANCE',
  RATE_LIMITED: 'RATE_LIMITED',
  BUSY: 'BUSY',
  NOT_FOUND: 'NOT_FOUND',
  NOT_ALLOWED: 'NOT_ALLOWED',
  WITHDRAW_DENIED: 'WITHDRAW_DENIED',
  VALIDATION: 'VALIDATION',
  COOLDOWN: 'COOLDOWN',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

// ---------------------------------------------------------------- Розыгрыши

export const GiveawayStatus = ['DRAFT', 'SCHEDULED', 'ACTIVE', 'FINISHED', 'CANCELLED'] as const;
export type GiveawayStatus = (typeof GiveawayStatus)[number];
export const GiveawayFinishMode = ['DATE', 'PARTICIPANTS', 'MANUAL'] as const;
export type GiveawayFinishMode = (typeof GiveawayFinishMode)[number];
export const GiveawayMediaType = ['IMAGE', 'GIF', 'VIDEO'] as const;
export type GiveawayMediaType = (typeof GiveawayMediaType)[number];

/** Условия участия. Нулевые значения = условие выключено. */
export interface GiveawayConditions {
  /** Взнос: XTR — Telegram Stars через счёт, COINS — внутренние звёзды с баланса. null — бесплатно. */
  fee: { amount: number; currency: 'XTR' | 'COINS' } | null;
  /** Подписка на каналы (бот должен быть админом канала). */
  channels: { chatId: string; title: string; link: string | null }[];
  /** Пригласить друзей за время розыгрыша (друг прошёл капчу и сделал прокрут). */
  inviteFriends: number;
  /** Сделать прокрутов за время розыгрыша. */
  spins: number;
  /** Пройденная капча (защита от ботов). */
  captcha: boolean;
  /** Минимум дней в игре. */
  minAgeDays: number;
}

export const EMPTY_CONDITIONS: GiveawayConditions = { fee: null, channels: [], inviteFriends: 0, spins: 0, captcha: true, minAgeDays: 0 };

export interface GiveawayPrizeDto {
  placeFrom: number;
  placeTo: number;
  prize: PrizeDto | null;
  coins: number;
  /** Произвольный приз: админ просто написал название (выдаётся вручную). */
  customName: string | null;
  customEmojiId: string | null;
  /** Готовое название для показа: подарок, «N звёзд» или произвольное. */
  name: string;
}

export interface GiveawayDto {
  id: string;
  title: string;
  description: string;
  mediaUrl: string | null;
  mediaType: GiveawayMediaType | null;
  /** NFT по ссылке: оригинал Lottie для Mini App, картинка и характеристики (null — обычный розыгрыш). */
  nft?: GiveawayNftDto | null;
  status: GiveawayStatus;
  startsAt: string | null;
  endsAt: string | null;
  finishMode: GiveawayFinishMode;
  maxParticipants: number | null;
  winnersCount: number;
  conditions: GiveawayConditions;
  prizes: GiveawayPrizeDto[];
  entriesCount: number;
  pinned: boolean;
  seedHash: string | null;
  finishedAt: string | null;
  serverTime: string;
  /** Для текущего игрока. */
  joined: boolean;
  ticket: number | null;
  myPlace: number | null;
}

export interface GiveawayNftDto {
  slug: string;
  num: number;
  title: string | null;
  lottieUrl: string | null;
  posterUrl: string | null;
  model: NftAttrDto | null;
  backdrop: NftAttrDto | null;
  symbol: NftAttrDto | null;
  issued: string | null;
}

export interface GiveawayCheckDto {
  key: 'fee' | 'channel' | 'friends' | 'spins' | 'captcha' | 'age';
  title: string;
  done: boolean;
  hint?: string;
  progress?: number;
  target?: number;
  link?: string | null;
}

export interface GiveawayWinnerDto {
  place: number;
  maskedName: string;
  prize: PrizeDto | null;
  coins: number;
  customName: string | null;
  customEmojiId: string | null;
  me: boolean;
}

export interface GiveawayDetailDto extends GiveawayDto {
  shareLink?: string;
  checks: GiveawayCheckDto[];
  /** Все условия, кроме взноса, выполнены. */
  ready: boolean;
  winners: GiveawayWinnerDto[];
  /** Раскрывается после итогов: sha256(seed) === seedHash. */
  seed: string | null;
}

export interface GiveawayJoinResultDto {
  joined: boolean;
  ticket: number | null;
  /** Взнос в Telegram Stars: откройте счёт, участие засчитается после оплаты. */
  invoice: { paymentId: string; link: string } | null;
  giveaway: GiveawayDetailDto;
}
