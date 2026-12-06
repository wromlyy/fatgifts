/**
 * Клиент admin-API. Токен хранится постоянно (localStorage, при запрете — sessionStorage, затем память):
 * вход подтверждается один раз на устройстве, дальше админка открывается сразу (сессия 30 дней,
 * продлевается при каждом заходе).
 */
const mem = new Map<string, string>();
const storages = (): Storage[] => {
  const out: Storage[] = [];
  for (const get of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      const s = get();
      if (s) out.push(s);
    } catch {
      /* недоступно в песочнице */
    }
  }
  return out;
};
const store = {
  get: (k: string) => {
    for (const s of storages()) {
      try {
        const v = s.getItem(k);
        if (v) return v;
      } catch {
        /* следующий */
      }
    }
    return mem.get(k) ?? null;
  },
  set: (k: string, v: string | null) => {
    if (v === null) mem.delete(k);
    else mem.set(k, v);
    for (const s of storages()) {
      try {
        if (v === null) s.removeItem(k);
        else s.setItem(k, v);
      } catch {
        /* следующий */
      }
    }
  },
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/**
 * База API относительно страницы: /admin/ → /api. Так админка работает и за прокси
 * с префиксом пути (…/admin/ → …/api).
 */
export const API_BASE = (() => {
  try {
    return new URL('../api', window.location.href.split('#')[0]).pathname.replace(/\/$/, '');
  } catch {
    return '/api';
  }
})();

let token = store.get('fw.admin');
export const getToken = () => token;
export function setToken(t: string | null) {
  token = t;
  store.set('fw.admin', t);
}

type ConfirmFn = (title: string) => Promise<boolean>;
let confirmFn: ConfirmFn = async (title) => window.confirm(title);
/** Регистрирует UI-диалог подтверждения критичных операций (см. ConfirmHost в ui.tsx). */
export const registerConfirm = (fn: ConfirmFn) => (confirmFn = fn);

let onUnauthorized: () => void = () => undefined;
export const registerUnauthorized = (fn: () => void) => (onUnauthorized = fn);

export interface CallOpts {
  /** Критичная операция: спросить пароль и передать его в X-Confirm-Password. */
  confirm?: string;
}

export async function api<T>(method: string, path: string, body?: unknown, opts: CallOpts = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (opts.confirm) {
    if (!(await confirmFn(opts.confirm))) throw new ApiError(0, 'CANCELLED', 'Операция отменена');
    headers['x-admin-confirm'] = 'yes';
  }
  const res = await fetch(`${API_BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) {
    const e = (json ?? {}) as { code?: string; message?: string; details?: unknown };
    if (res.status === 401 && !path.startsWith('/admin/auth')) {
      setToken(null);
      onUnauthorized();
    }
    throw new ApiError(res.status, e.code ?? 'HTTP', e.message ?? `Ошибка ${res.status}`, e.details);
  }
  return json as T;
}

export const get = <T>(p: string) => api<T>('GET', p);
export const post = <T>(p: string, b?: unknown, o?: CallOpts) => api<T>('POST', p, b ?? {}, o);
export const put = <T>(p: string, b?: unknown, o?: CallOpts) => api<T>('PUT', p, b ?? {}, o);
export const del = <T>(p: string, o?: CallOpts) => api<T>('DELETE', p, o?.confirm ? {} : undefined, o);

/** Скачать файл с авторизацией (CSV-экспорт). */
export async function download(path: string, filename: string) {
  const res = await fetch(`${API_BASE}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(res.status, 'HTTP', `Ошибка ${res.status}`);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Загрузка медиа сырым телом → URL в S3. */
export async function upload(file: File, folder: 'prizes' | 'broadcasts' | 'banners' | 'giveaways'): Promise<string> {
  const res = await fetch(`${API_BASE}/admin/upload?folder=${folder}`, { method: 'POST', headers: { 'content-type': file.type, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: file });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json.code ?? 'HTTP', json.message ?? 'Не удалось загрузить');
  return json.url;
}

export interface SessionImportResult {
  format: 'telethon' | 'pyrogram';
  userId: string;
  username: string | null;
  name: string;
  apiIdMismatch: boolean;
}

/** Импорт юзербота бинарным файлом .session (Telethon / Pyrogram). Спрашивает пароль подтверждения. */
export async function uploadSessionFile(file: File): Promise<SessionImportResult> {
  if (!(await confirmFn(`Подключить подарочный аккаунт из файла «${file.name}». Текущая сессия будет заменена`))) throw new ApiError(0, 'CANCELLED', 'Операция отменена');
  const res = await fetch(`${API_BASE}/admin/gift/session-file`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'x-admin-confirm': 'yes', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: file,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json.code ?? 'HTTP', json.message ?? 'Не удалось подключить сессию');
  return json as SessionImportResult;
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : 'Ошибка');
export const ppmToPct = (ppm: number) => `${(ppm / 10_000).toLocaleString('ru-RU', { maximumFractionDigits: 4 })}%`;
/** Как часто выпадает: «≈1 из 200», «не выпадает», «всегда». */
export const chanceOdds = (ppm: number) => {
  const p = Math.max(0, Math.round(ppm || 0));
  if (p === 0) return 'не выпадает';
  if (p >= 1_000_000) return 'всегда';
  return `≈1 из ${Math.round(1_000_000 / p).toLocaleString('ru-RU')}`;
};
/** Понятная подпись шанса: «0,5% (≈1 из 200)». */
export const chanceText = (ppm: number) => {
  const p = Math.max(0, Math.round(ppm || 0));
  if (p === 0) return '0% (не выпадает)';
  if (p >= 1_000_000) return '100% (всегда)';
  return `${ppmToPct(p)} (≈1 из ${Math.round(1_000_000 / p).toLocaleString('ru-RU')})`;
};
export const dt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—');
