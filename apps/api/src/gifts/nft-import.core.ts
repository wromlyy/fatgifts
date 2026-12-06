/**
 * Разбор данных NFT-подарка без сети (тестируется на сохранённой странице).
 * Источник 1: https://t.me/nft/<slug>-<num> — og:title, og:image, таблица tgme_gift_table.
 * Источник 2 (запасной): https://nft.fragment.com/gift/<slug>-<num>.json — без процентов редкости.
 */

export interface NftAttr {
  name: string;
  /** Редкость в процентах (3 = 3%), null — неизвестна */
  rarity: number | null;
}

export interface NftData {
  title: string | null;
  imageUrl: string | null;
  model: NftAttr | null;
  backdrop: NftAttr | null;
  symbol: NftAttr | null;
  /** «2 825/2 861» */
  issued: string | null;
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e: string) => {
    if (ENT[e]) return ENT[e];
    if (/^#x/i.test(e)) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (/^#\d/.test(e)) return String.fromCodePoint(Number(e.slice(1)));
    return m;
  });
const text = (s: string) => decode(s.replace(/<[^>]+>/g, ' ')).replace(/[\s\u00a0\u202f]+/g, ' ').trim();

function meta(html: string, prop: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i');
  const tag = re.exec(html)?.[0];
  const content = tag && /content=["']([^"']*)["']/i.exec(tag)?.[1];
  return content ? decode(content).trim() : null;
}

function attr(cell: string): NftAttr | null {
  const t = text(cell);
  if (!t) return null;
  const m = /^(.*?)\s*([\d]+(?:[.,]\d+)?)\s*%$/.exec(t);
  if (m) return { name: m[1].trim(), rarity: Number(m[2].replace(',', '.')) };
  return { name: t, rarity: null };
}

/** Страница t.me/nft/… → данные. Если это не страница NFT, все поля null. */
export function parseNftPage(html: string): NftData {
  const out: NftData = { title: meta(html, 'og:title'), imageUrl: meta(html, 'og:image'), model: null, backdrop: null, symbol: null, issued: null };
  const i = html.indexOf('tgme_gift_table');
  if (i < 0) return { ...out, title: out.title && /#\d+/.test(out.title) ? out.title : null };
  const seg = html.slice(i, i + 20000);
  for (const row of seg.match(/<tr[\s>][\s\S]*?<\/tr>/gi) ?? []) {
    const th = text(/<th[^>]*>([\s\S]*?)<\/th>/i.exec(row)?.[1] ?? '').toLowerCase();
    const td = /<td[^>]*>([\s\S]*?)<\/td>/i.exec(row)?.[1] ?? '';
    if (th === 'model') out.model = attr(td);
    else if (th === 'backdrop') out.backdrop = attr(td);
    else if (th === 'symbol') out.symbol = attr(td);
    else if (th === 'quantity') out.issued = text(td).replace(/\s*issued$/i, '') || null;
  }
  return out;
}

/** JSON с Fragment → данные (редкость неизвестна). */
export function parseFragmentJson(json: unknown): NftData {
  const j = (json ?? {}) as { name?: unknown; image?: unknown; attributes?: { trait_type?: unknown; value?: unknown }[] };
  const get = (k: string): NftAttr | null => {
    const v = Array.isArray(j.attributes) ? j.attributes.find((a) => String(a?.trait_type).toLowerCase() === k)?.value : undefined;
    return typeof v === 'string' && v ? { name: v, rarity: null } : null;
  };
  return {
    title: typeof j.name === 'string' ? j.name : null,
    imageUrl: typeof j.image === 'string' ? j.image : null,
    model: get('model'),
    backdrop: get('backdrop'),
    symbol: get('symbol'),
    issued: null,
  };
}

/** Скачивать можно только с этих хостов (защита от SSRF). */
export function isAllowedNftHost(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 't.me' || h === 'telegram.me' || h === 'nft.fragment.com' || /^cdn\d*\.telesco\.pe$/.test(h) || /^cdn\d*\.telegram-cdn\.org$/.test(h);
  } catch {
    return false;
  }
}

/** Подпись характеристики: «Pumpkin · 3%». */
export function attrLabel(a: NftAttr | null): string {
  if (!a) return '—';
  return a.rarity === null ? a.name : `${a.name} · ${String(a.rarity).replace('.', ',')}%`;
}

/** Название без номера: «Plush Pepe #1» → «Plush Pepe». */
export function baseTitle(title: string | null, slug: string): string {
  const t = (title ?? '').replace(/\s*#\d+\s*$/, '').trim();
  return t || slug.replace(/([a-z])([A-Z])/g, '$1 $2');
}
