/** Мелкие утилиты: время по UTC, маскирование ников, JSON. */

export function dayKey(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}

export function startOfUtcDay(d: Date = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function startOfUtcWeek(d: Date = new Date()): Date {
  const day = startOfUtcDay(d);
  const dow = (day.getUTCDay() + 6) % 7; // понедельник = 0
  return addDays(day, -dow);
}

export function yesterdayKey(d: Date = new Date()): string {
  return dayKey(addDays(d, -1));
}

/** «alexander» → «al•••er», короткие ники — первая буква. */
export function maskName(username?: string | null, firstName?: string | null): string {
  const name = (username || firstName || 'Игрок').trim();
  if (name.length <= 3) return `${name[0]}••`;
  if (name.length <= 5) return `${name.slice(0, 1)}•••${name.slice(-1)}`;
  return `${name.slice(0, 2)}•••${name.slice(-2)}`;
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function subnetOf(ip?: string | null): string | null {
  if (!ip) return null;
  const v4 = ip.replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return v4.split('.').slice(0, 3).join('.') + '.0/24';
  if (ip.includes(':')) return ip.split(':').slice(0, 4).join(':') + '::/64';
  return null;
}

export function formatWait(sec: number): string {
  if (sec < 60) return `${sec} с`;
  if (sec < 3600) return `${Math.ceil(sec / 60)} мин`;
  if (sec < 86400) return `${Math.ceil(sec / 3600)} ч`;
  return `${Math.ceil(sec / 86400)} дн`;
}

export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}
