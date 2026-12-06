/**
 * Ядро покупки подарков Telegram за звёзды с баланса игрока (User.coins).
 * Без зависимостей от NestJS/Prisma — чтобы списание и откат проверялись тестом с моками.
 *
 * Порядок: дубль по idempotencyKey → атомарное списание (coins >= price) + запись PENDING →
 * sendGift → SENT; при ошибке sendGift звёзды возвращаются, запись FAILED.
 * Бот платит за подарок из СВОЕГО Stars-баланса, поэтому нехватка у бота — тоже откат.
 */

export type GiftPurchaseStatus = 'PENDING' | 'SENT' | 'FAILED';

export interface PurchaseRow {
  id: string;
  giftId: string;
  priceStars: number;
  status: GiftPurchaseStatus | string;
  error?: string | null;
}

export interface GiftShopDeps {
  findByKey(key: string): Promise<PurchaseRow | null>;
  /** Атомарно: списать price, если coins >= price, и создать запись PENDING. null — не хватает звёзд. */
  debit(userId: string, price: number, giftId: string, key: string): Promise<PurchaseRow | null>;
  sendGift(telegramId: string, giftId: string): Promise<void>;
  markSent(id: string): Promise<void>;
  /** Вернуть price на баланс и пометить запись FAILED с текстом ошибки. */
  refund(userId: string, price: number, id: string, error: string): Promise<void>;
}

export class GiftShopError extends Error {
  constructor(readonly code: 'INSUFFICIENT' | 'SEND_FAILED' | 'BOT_NO_STARS', message: string) {
    super(message);
  }
}

/** Цена для игрока: цена подарка в Stars плюс наценка, округление вверх. */
export function priceWithMarkup(starCount: number, markupPercent: number): number {
  const m = Math.max(0, Number(markupPercent) || 0);
  return Math.max(1, Math.ceil(starCount * (1 + m / 100)));
}

const BOT_NO_STARS = /BALANCE_TOO_LOW|not enough|STARGIFT_.*BALANCE|insufficient/i;

export async function buyCore(
  deps: GiftShopDeps,
  input: { userId: string; telegramId: string; giftId: string; price: number; key: string },
): Promise<{ purchase: PurchaseRow; duplicate: boolean }> {
  const dup = await deps.findByKey(input.key);
  if (dup) return { purchase: dup, duplicate: true };

  const row = await deps.debit(input.userId, input.price, input.giftId, input.key);
  if (!row) throw new GiftShopError('INSUFFICIENT', 'Не хватает звёзд на балансе');

  try {
    await deps.sendGift(input.telegramId, input.giftId);
  } catch (err) {
    const msg = String((err as Error)?.message ?? err).slice(0, 500);
    await deps.refund(input.userId, input.price, row.id, msg);
    if (BOT_NO_STARS.test(msg)) throw new GiftShopError('BOT_NO_STARS', 'Магазин временно недоступен: у бота закончились звёзды. Звёзды вернулись на баланс');
    throw new GiftShopError('SEND_FAILED', 'Не удалось отправить подарок. Звёзды вернулись на баланс');
  }
  await deps.markSent(row.id);
  return { purchase: { ...row, status: 'SENT' }, duplicate: false };
}
