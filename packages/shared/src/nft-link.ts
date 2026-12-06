/**
 * Ссылки на NFT-подарки Telegram (коллекционные подарки).
 *
 * Что проверено перед написанием (01.12):
 * - https://t.me/nft/PlushPepe-1 → 200. Картинка: <meta property="og:image"> (cdn*.telesco.pe/file/….jpg),
 *   название: <meta property="og:title" content="Plush Pepe #1">.
 *   Характеристики: <table class="tgme_gift_table">, строки <tr><th>Model</th><td>Pumpkin <mark>3%</mark></td></tr>,
 *   также Backdrop, Symbol и Quantity («2 825/2 861 issued»), Owner — не сохраняем.
 * - Запасной источник: https://nft.fragment.com/gift/<slug в нижнем регистре>-<num>.json → {name, image(.webp), attributes[{trait_type, value}]}
 *   (без процентов редкости); картинки .webp и .large.jpg тоже отдают 200.
 * - gramjs (telegram 2.26.22): есть payments.GetSavedStarGifts, payments.TransferStarGift, StarGiftUnique {slug, num, attributes},
 *   SavedStarGift {msgId, transferStars}, InputSavedStarGiftUser {msgId}, InputInvoiceStarGiftTransfer {stargift, toId}.
 *   InputSavedStarGiftSlug в этой версии нет: NFT на подарочном аккаунте ищем по slug и num среди GetSavedStarGifts.
 *   Если transferStars задан — передача платная: GetPaymentForm(InputInvoiceStarGiftTransfer) → SendStarsForm; иначе TransferStarGift.
 */

export interface NftLink {
  /** Название коллекции латиницей, как в ссылке: PlushPepe */
  slug: string;
  /** Номер экземпляра */
  num: number;
  /** Каноническая ссылка https://t.me/nft/<slug>-<num> */
  url: string;
}

const SLUG_NUM = /^([A-Za-z0-9]+)-([1-9]\d{0,8})$/;

/**
 * Разбор ссылки на NFT. Принимает:
 *   t.me/nft/PlushPepe-1, https://t.me/nft/PlushPepe-1?start=x, telegram.me/nft/…,
 *   nft.fragment.com/gift/plushpepe-1(.webp|.large.jpg|.json) и просто «PlushPepe-1».
 * Возвращает null, если это не ссылка на NFT.
 */
export function parseNftLink(input: string): NftLink | null {
  let s = String(input ?? '').trim();
  if (!s || s.length > 300) return null;
  s = s.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  let tail: string | null = null;
  const tme = /^(?:t|telegram)\.me\/nft\/([^/?#\s]+)/i.exec(s);
  const frag = /^nft\.fragment\.com\/gift\/([^/?#\s]+)/i.exec(s);
  if (tme) tail = tme[1];
  else if (frag) tail = frag[1].replace(/\.(webp|large\.jpg|jpg|png|json|lottie\.json)$/i, '');
  else if (!s.includes('/')) tail = s;
  if (!tail) return null;
  try {
    tail = decodeURIComponent(tail);
  } catch {
    return null;
  }
  const m = SLUG_NUM.exec(tail);
  if (!m) return null;
  const num = Number(m[2]);
  if (!Number.isSafeInteger(num) || num < 1) return null;
  return { slug: m[1], num, url: `https://t.me/nft/${m[1]}-${num}` };
}

/** Запасные адреса на Fragment (slug в нижнем регистре). */
export function nftFragmentUrls(slug: string, num: number) {
  const base = `https://nft.fragment.com/gift/${slug.toLowerCase()}-${num}`;
  return { json: `${base}.json`, webp: `${base}.webp`, jpg: `${base}.large.jpg` };
}

/** Slug приза для NFT: nft_<slug>_<num> (латиница, цифры и _). */
export function nftPrizeSlug(slug: string, num: number) {
  return `nft_${slug.toLowerCase()}_${num}`;
}
