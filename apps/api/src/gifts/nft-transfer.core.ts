/**
 * Поиск NFT на подарочном аккаунте и разбор ошибок передачи. Без сети и gramjs, чтобы покрыть тестом.
 * gramjs 2.26.22: payments.GetSavedStarGifts → SavedStarGift { gift: StarGiftUnique { slug, num }, msgId, transferStars, canTransferAt };
 * передача: payments.TransferStarGift (бесплатно) или InputInvoiceStarGiftTransfer → GetPaymentForm → SendStarsForm (за Stars).
 */
export interface SavedNft {
  slug: string | null;
  num: number | null;
  msgId: number | null;
  transferStars: number;
  canTransferAt: number | null;
}

export interface OwnedNft {
  msgId: number;
  transferStars: number;
  canTransferAt: number | null;
}

/** У StarGiftUnique slug бывает «PlushPepe-1» (с номером) — сравниваем оба варианта, без учёта регистра. */
export function pickOwnedNft(gifts: SavedNft[], slug: string, num: number): OwnedNft | null {
  const want = slug.toLowerCase();
  for (const g of gifts) {
    if (!g.slug || g.msgId == null) continue;
    const s = g.slug.toLowerCase();
    if (s === `${want}-${num}` || (s === want && g.num === num)) return { msgId: g.msgId, transferStars: Math.max(0, g.transferStars || 0), canTransferAt: g.canTransferAt ?? null };
  }
  return null;
}

/** Сколько секунд ждать до разрешённой передачи (0 — можно сейчас). */
export function cooldownSeconds(canTransferAt: number | null, nowMs = Date.now()): number {
  if (!canTransferAt) return 0;
  return Math.max(0, Math.ceil(canTransferAt - nowMs / 1000));
}

export const NFT_MANUAL_MESSAGE = 'NFT будет отправлен вручную';
