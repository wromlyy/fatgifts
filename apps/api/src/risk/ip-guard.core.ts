import { isIP } from 'node:net';
/**
 * Защита от мультиаккаунтов по IP: чистые функции без NestJS/Prisma (проверяются тестом).
 * В Colab/за туннелем все запросы могут идти с 127.0.0.1 — приватные и пустые IP не учитываются.
 */

export interface IpGuardSettings {
  enabled: boolean;
  maxAccountsPerIp: number;
  windowHours: number;
  whitelist: string[];
}

/** Убрать ::ffff: у IPv4-mapped адресов и пробелы. */
export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const raw = String(ip).trim().replace(/^\[([a-f0-9:]+)\](?::\d+)?$/i, '$1').replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1');
  if (raw.includes('%') || !isIP(raw)) return null;
  if (isIP(raw) === 4) return raw;
  const v6 = new URL(`http://[${raw}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(v6);
  if (!mapped) return v6;
  const hi = parseInt(mapped[1]!, 16);
  const lo = parseInt(mapped[2]!, 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
}

/** Частные, локальные и служебные адреса — по ним не считаем мультиаккаунты. */
export function isPrivateIp(ip: string | null | undefined): boolean {
  const s = normalizeIp(ip);
  if (!s) return true;
  if (s === '::1' || s === '::' || s.toLowerCase() === 'localhost') return true;
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(s) || /^(fe[89ab][0-9a-f]|ff[0-9a-f]{2}):/i.test(s)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a >= 224 || a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

// Express разбирает X-Forwarded-For справа налево до границы доверенных прокси.
// При неполной цепочке адрес самого прокси нельзя записывать как IP игрока.
export function requestIp(req: {
  ip?: string; ips: string[]; app: { get(name: string): any };
  headers: Record<string, string | string[] | undefined>;
}): string | null {
  const hops = req.app.get('trust proxy') as number;
  const header = req.app.get('client ip header') as string;
  let value: string | undefined = req.ip;
  if (hops > 0) {
    if (header === 'x-forwarded-for') {
      if (req.ips.length < hops) return null;
    } else {
      const raw = req.headers[header];
      if (typeof raw !== 'string') return null;
      value = raw;
    }
  }
  const ip = normalizeIp(value);
  return isPrivateIp(ip) ? null : ip;
}

export type IpDecision = { kind: 'SKIP'; reason: string } | { kind: 'OK'; count: number } | { kind: 'FLAG'; count: number };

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
  if (input.countOnIp > Math.max(1, cfg.maxAccountsPerIp)) return { kind: 'FLAG', count: input.countOnIp };
  return { kind: 'OK', count: input.countOnIp };
}

export const IP_BAN_REASON = 'multiaccount_ip';
