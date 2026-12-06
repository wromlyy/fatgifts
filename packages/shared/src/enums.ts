/**
 * Строковые «enum'ы». В Prisma-схеме соответствующие поля — обычные String,
 * чтобы схема одинаково работала на SQLite и PostgreSQL. Валидация значений
 * выполняется в коде через isOneOf / assertOneOf.
 */

export const PrizeType = ['VIRTUAL', 'REAL', 'COINS', 'CAPS', 'EMPTY', 'NFT'] as const;
export type PrizeType = (typeof PrizeType)[number];

export const WithdrawalStatus = [
  'PENDING', // Ожидает
  'PROCESSING', // В обработке
  'SENT', // Отправлено
  'RECEIVED', // Получено
  'REJECTED', // Отклонено
  'FAILED', // Ошибка
] as const;
export type WithdrawalStatus = (typeof WithdrawalStatus)[number];

export const WithdrawalStatusLabel: Record<WithdrawalStatus, string> = {
  PENDING: 'Ожидает',
  PROCESSING: 'В обработке',
  SENT: 'Отправлено',
  RECEIVED: 'Получено',
  REJECTED: 'Отклонено',
  FAILED: 'Ошибка',
};

export const PaymentStatus = ['PENDING', 'PAID', 'FAILED'] as const;
export type PaymentStatus = (typeof PaymentStatus)[number];

export const PaymentPurpose = ['SPIN_PACKAGE', 'TOPUP_EXCHANGE', 'PROMO_BUNDLE', 'GIVEAWAY_ENTRY', 'GIFT_PURCHASE'] as const;
export type PaymentPurpose = (typeof PaymentPurpose)[number];

export const CaptchaKind = ['IMAGE_TEXT', 'PICK_OBJECT', 'MATH', 'BUTTON_ORDER', 'TURNSTILE'] as const;
export type CaptchaKind = (typeof CaptchaKind)[number];

export const CaptchaTrigger = [
  'ONBOARDING',
  'HIGH_RISK',
  'FAST_SPINS',
  'FIRST_WITHDRAWAL',
  'EVERY_NTH_SPIN',
  'DEVICE_CHANGE',
  'SUSPICIOUS',
] as const;
export type CaptchaTrigger = (typeof CaptchaTrigger)[number];

export const RiskDecision = ['ALLOW', 'CAPTCHA', 'SHADOW_BAN', 'BLOCK_WITHDRAWAL', 'BAN'] as const;
export type RiskDecision = (typeof RiskDecision)[number];

export const ReferralStatus = ['PENDING', 'QUALIFIED', 'REWARDED', 'REJECTED'] as const;
export type ReferralStatus = (typeof ReferralStatus)[number];

export const ChannelRequirementMode = ['ENTRY', 'SPIN', 'WITHDRAWAL'] as const;
export type ChannelRequirementMode = (typeof ChannelRequirementMode)[number];

export const BroadcastStatus = ['DRAFT', 'SCHEDULED', 'RUNNING', 'PAUSED', 'DONE', 'CANCELLED'] as const;
export type BroadcastStatus = (typeof BroadcastStatus)[number];

export const AdminRole = ['OWNER', 'ADMIN', 'MODERATOR', 'ANALYST'] as const;
export type AdminRole = (typeof AdminRole)[number];

export const GiftSenderMode = ['USERBOT', 'MANUAL'] as const;
export type GiftSenderMode = (typeof GiftSenderMode)[number];

export const TaskKind = ['SUBSCRIBE', 'INVITE', 'STREAK', 'PURCHASE', 'DAILY'] as const;
export type TaskKind = (typeof TaskKind)[number];

export const SupportStatus = ['OPEN', 'ANSWERED', 'CLOSED'] as const;
export type SupportStatus = (typeof SupportStatus)[number];

export function isOneOf<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

export function assertOneOf<T extends readonly string[]>(values: T, value: unknown, field = 'value'): T[number] {
  if (!isOneOf(values, value)) {
    throw new Error(`Invalid ${field}: ${String(value)}. Expected one of ${values.join(', ')}`);
  }
  return value;
}
