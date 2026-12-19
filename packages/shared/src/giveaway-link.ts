/** Параметр Telegram Mini App содержит розыгрыш и реферальный код пригласившего. */
export function giveawayStartParam(id: string, refCode?: string): string {
  const base = `gw_${id}`;
  return refCode ? `${base}_ref_${refCode}` : base;
}

export function parseGiveawayStartParam(value: string): { id: string; refCode: string | null } | null {
  const match = /^gw_([A-Za-z0-9]{1,40})(?:_ref_([A-Za-z0-9_-]{4,32}))?$/.exec(value);
  return match ? { id: match[1]!, refCode: match[2] ?? null } : null;
}

/** Адрес бота/имя Mini App сохраняются из серверной реферальной ссылки. */
export function giveawayShareLink(base: string, id: string): string {
  const refCode = /[?&]startapp=ref_([A-Za-z0-9_-]{4,32})(?:&|$)/.exec(base)?.[1];
  return `${base.split(/[?#]/)[0]}?startapp=${giveawayStartParam(id, refCode)}`;
}
