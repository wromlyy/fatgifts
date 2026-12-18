/**
 * Защита от мультиаккаунтов по IP: чистые функции без NestJS/Prisma (проверяются тестом).
 * В Colab/за туннелем все запросы могут идти с 127.0.0.1 — приватные и пустые IP не учитываются.
 */

export interface IpGuardSettings {
  enabled: boolean;
  maxAccountsPerIp: number;
  windowHours: number;
  action: 'BAN' | 'FLAG';
  banAll: boolean;
  whitelist: string[];
}

/** Убрать ::ffff: у IPv4-mapped адресов и пробелы. */
export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const s = String(ip).trim().replace(/^::ffff:/i, '');
  return s || null;
}

/** Частные, локальные и служебные адреса — по ним не считаем мультиаккаунты. */
export function isPrivateIp(ip: string | null | undefined): boolean {
  const s = normalizeIp(ip);
  if (!s) return true;
  if (s === '::1' || s === '::' || s.toLowerCase() === 'localhost') return true;
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(s) || /^fe80:/i.test(s)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/**
 * IP клиента: req.ip (trust proxy уже учтён), а если он приватный (туннель, Colab) —
 * первый публичный адрес из X-Forwarded-For.
 */
export function clientIp(reqIp: string | null | undefined, xff: string | string[] | null | undefined): string | null {
  const direct = normalizeIp(reqIp);
  if (direct && !isPrivateIp(direct)) return direct;
  const list = (Array.isArray(xff) ? xff.join(',') : xff ?? '').split(',').map((x) => normalizeIp(x)).filter((x): x is string => Boolean(x));
  return list.find((x) => !isPrivateIp(x)) ?? direct;
}

/**
 * Реальный IP клиента за любым числом прокси (Bothost, Cloudflare, nginx): Express при trust proxy=1 отдаёт
 * адрес ближайшего прокси — у всех игроков он одинаковый. Берём заголовки в порядке доверия:
 * CF-Connecting-IP → True-Client-IP → первый публичный адрес из X-Forwarded-For → X-Real-IP → req.ip.
 */
export function requestIp(req: { ip?: string | null; headers?: Record<string, string | string[] | undefined> }): string | null {
  const h = (name: string) => {
    const v = req.headers?.[name];
    return Array.isArray(v) ? v[0] : v;
  };
  for (const name of ['cf-connecting-ip', 'true-client-ip']) {
    const ip = normalizeIp(h(name));
    if (ip && !isPrivateIp(ip)) return ip;
  }
  const fromXff = (req.headers?.['x-forwarded-for'] ? String(Array.isArray(req.headers['x-forwarded-for']) ? req.headers['x-forwarded-for'].join(',') : req.headers['x-forwarded-for']) : '')
    .split(',')
    .map((x) => normalizeIp(x))
    .find((x): x is string => Boolean(x) && !isPrivateIp(x as string));
  if (fromXff) return fromXff;
  const real = normalizeIp(h('x-real-ip'));
  if (real && !isPrivateIp(real)) return real;
  return normalizeIp(req.ip ?? null);
}

export type IpDecision = { kind: 'SKIP'; reason: string } | { kind: 'OK'; count: number } | { kind: 'BAN' | 'FLAG'; count: number };

/**
 * Решение при регистрации. countOnIp — сколько разных аккаунтов (включая новый)
 * зарегистрировано с этого IP за окно.
 */
export function decideIp(cfg: IpGuardSettings, input: { ip: string | null; isAdmin: boolean; countOnIp: number }): IpDecision {
  if (!cfg.enabled) return { kind: 'SKIP', reason: 'disabled' };
  if (input.isAdmin) return { kind: 'SKIP', reason: 'admin' };
  const ip = normalizeIp(input.ip);
  if (!ip || isPrivateIp(ip)) return { kind: 'SKIP', reason: 'private' };
  if ((cfg.whitelist ?? []).map((w) => normalizeIp(w)).includes(ip)) return { kind: 'SKIP', reason: 'whitelist' };
  if (input.countOnIp > Math.max(1, cfg.maxAccountsPerIp)) return { kind: cfg.action === 'FLAG' ? 'FLAG' : 'BAN', count: input.countOnIp };
  return { kind: 'OK', count: input.countOnIp };
}

export const IP_BAN_REASON = 'multiaccount_ip';
