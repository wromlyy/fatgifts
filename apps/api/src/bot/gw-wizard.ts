/**
 * Мастер розыгрыша в админ-боте: чистые функции без Nest и Telegram, чтобы их можно было проверить тестом.
 * Черновик живёт в KvService (ключ gwdraft:<adminId>, TTL сутки), в БД ничего не пишется до «Создать черновик».
 * Бизнес-логика розыгрышей остаётся в GiveawaysService: мастер только собирает GiveawayInput.
 */

export type GwMediaKind = 'PHOTO' | 'VIDEO' | 'ANIMATION';

export interface GwChannel {
  chatId: string;
  title: string;
  link: string | null;
}

export interface GwDraft {
  /** id существующего розыгрыша, если мастер запущен для правки. */
  editId?: string;
  title: string; // Telegram HTML, с премиум-эмодзи
  html: string; // описание, Telegram HTML
  mediaUrl: string | null; // /uploads/... или URL S3 после загрузки
  mediaKind: GwMediaKind | null;
  /** file_id Telegram — для предпросмотра, пока обложка не видна по ссылке (Colab без домена). */
  fileId?: string | null;
  prizeId: string | null;
  prizeLabel: string | null;
  coins: number;
  customName: string | null;
  customEmojiId?: string | null;
  winners: number;
  channels: GwChannel[];
  spins: number;
  endsAt: string | null; // ISO
  /** NFT по ссылке: анимация MP4 уже в mediaUrl (mediaKind ANIMATION), здесь данные для карточки. */
  nftSlug?: string | null;
  nftNumber?: number | null;
  nftAttrsJson?: string | null;
  nftLottieUrl?: string | null;
  nftPosterUrl?: string | null;
}

/** Подпись к анимации NFT: «Модель Pumpkin · Фон Onyx Black · Символ Illuminati · #1». */
export function nftCaption(a: { num: number; model?: { name: string } | null; backdrop?: { name: string } | null; symbol?: { name: string } | null }): string {
  const parts = [a.model?.name && `Модель ${a.model.name}`, a.backdrop?.name && `Фон ${a.backdrop.name}`, a.symbol?.name && `Символ ${a.symbol.name}`, `#${a.num}`].filter(Boolean);
  return parts.join(' · ');
}

export const GW_DRAFT_TTL_SEC = 24 * 3600;
export const GW_DRAFT_KEY = (adminId: number | string) => `gwdraft:${adminId}`;

export function emptyDraft(): GwDraft {
  return { title: '', html: '', mediaUrl: null, mediaKind: null, prizeId: null, prizeLabel: null, coins: 0, customName: null, winners: 1, channels: [], spins: 0, endsAt: null };
}

/** Кнопки длительности: код → миллисекунды. Коды короткие, чтобы callback_data ≤ 64 байт. */
export const DURATIONS: Record<string, { label: string; ms: number }> = {
  '1h': { label: '1 час', ms: 3600_000 },
  '6h': { label: '6 часов', ms: 6 * 3600_000 },
  '24h': { label: '24 часа', ms: 24 * 3600_000 },
  '3d': { label: '3 дня', ms: 3 * 24 * 3600_000 },
};

const MSK_OFFSET_MS = 3 * 3600_000;

/**
 * «ДД.ММ ЧЧ:ММ» (или «ДД.ММ.ГГГГ ЧЧ:ММ») по московскому времени → Date.
 * Год по умолчанию текущий; если дата уже прошла — следующий год. null — не распознано.
 */
export function parseEndInput(text: string, now: Date = new Date()): Date | null {
  const m = /^\s*(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+(\d{1,2}):(\d{2})\s*$/.exec(text);
  if (!m) return null;
  const [day, month, hour, minute] = [Number(m[1]), Number(m[2]), Number(m[4]), Number(m[5])];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const mskNow = new Date(now.getTime() + MSK_OFFSET_MS);
  let year = m[3] ? Number(m[3]) : mskNow.getUTCFullYear();
  const build = (y: number) => {
    const utc = Date.UTC(y, month - 1, day, hour, minute) - MSK_OFFSET_MS;
    const d = new Date(utc);
    // 31.02 и подобные — Date.UTC переносит на март: такую дату не принимаем.
    const back = new Date(utc + MSK_OFFSET_MS);
    return back.getUTCDate() === day && back.getUTCMonth() === month - 1 ? d : null;
  };
  let d = build(year);
  if (!d) return null;
  if (!m[3] && d.getTime() <= now.getTime()) {
    year += 1;
    d = build(year);
  }
  return d;
}

/** Конец розыгрыша по кнопке длительности. */
export function endFromDuration(code: string, now: Date = new Date()): Date | null {
  const d = DURATIONS[code];
  return d ? new Date(now.getTime() + d.ms) : null;
}

/** Медиа Telegram → тип медиа розыгрыша в БД. */
export function giveawayMediaType(kind: GwMediaKind | null): 'IMAGE' | 'GIF' | 'VIDEO' | null {
  return kind === 'PHOTO' ? 'IMAGE' : kind === 'ANIMATION' ? 'GIF' : kind === 'VIDEO' ? 'VIDEO' : null;
}

/** Что ещё не заполнено, по-русски. Пустой список — можно создавать. */
export function missingFields(d: GwDraft): string[] {
  const out: string[] = [];
  if (!d.title.trim()) out.push('название');
  if (!d.prizeId && !d.coins && !d.customName) out.push('приз');
  if (!d.endsAt) out.push('время окончания');
  else if (new Date(d.endsAt).getTime() <= Date.now()) out.push('время окончания (уже прошло)');
  return out;
}

/** Черновик мастера → вход GiveawaysService.create/update (дальше его проверяет GiveawayInputSchema). */
export function draftToInput(d: GwDraft) {
  const winners = Math.max(1, Math.min(10_000, Math.round(d.winners || 1)));
  return {
    title: d.title,
    description: d.html,
    mediaUrl: d.mediaUrl,
    mediaType: d.mediaUrl ? giveawayMediaType(d.mediaKind) : null,
    startsAt: null,
    endsAt: d.endsAt,
    finishMode: 'DATE' as const,
    maxParticipants: null,
    conditions: { fee: null, channels: d.channels, inviteFriends: 0, spins: Math.max(0, Math.round(d.spins)), captcha: true, minAgeDays: 0 },
    prizes: [{ placeFrom: 1, placeTo: winners, prizeId: d.prizeId, coins: d.prizeId ? 0 : Math.max(0, Math.round(d.coins)), customName: d.prizeId || d.coins ? null : d.customName, customEmojiId: d.customEmojiId ?? null }],
    autoAward: true,
    recheckOnFinish: true,
    pinned: false,
    notifyOnPublish: true,
    postChatIds: [] as string[],
    postResults: true,
    nftSlug: d.nftSlug ?? null,
    nftNumber: d.nftSlug ? d.nftNumber ?? null : null,
    nftAttrsJson: d.nftSlug ? d.nftAttrsJson ?? null : null,
    nftLottieUrl: d.nftSlug ? d.nftLottieUrl ?? null : null,
    nftPosterUrl: d.nftSlug ? d.nftPosterUrl ?? null : null,
  };
}

/** Telegram ограничивает callback_data 64 байтами (UTF-8). */
export function fitsCallback(data: string): boolean {
  return Buffer.byteLength(data, 'utf8') <= 64;
}

/** Смещения Telegram задаются в единицах UTF-16 исходного сообщения, до trim(). */
export function parsePrizeText(raw: string, entities: { type: string; offset: number; length: number; custom_emoji_id?: string }[] = []) {
  const icon = entities.find((e) => e.type === 'custom_emoji' && /^\d{5,25}$/.test(e.custom_emoji_id ?? ''));
  if (!icon) return { label: raw.trim(), customEmojiId: null };
  const label = (raw.slice(0, icon.offset) + raw.slice(icon.offset + icon.length)).trim();
  return { label: label || 'Приз', customEmojiId: icon.custom_emoji_id! };
}
