import type { ApiErrorBody, AuthResponse } from '@fw/shared';
import { isTelegram, tg } from './tg';
import { safeStorage } from './storage';
import { collectDevice } from './fingerprint';
import { demoFetch } from './demo';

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

/** Вне Telegram (браузер, превью) приложение работает на демо-данных без сервера. */
export const demoMode = !isTelegram;

let token: string | null = safeStorage.get('fw.token');
let deviceId: string | null = safeStorage.get('fw.dev');

export function randomKey(): string {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function raw<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (demoMode) return demoFetch<T>(method, path, body);
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(deviceId ? { 'x-device-id': deviceId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const e = (json ?? {}) as Partial<ApiErrorBody>;
    throw new ApiError(res.status, e.code ?? 'HTTP_ERROR', e.message ?? 'Ошибка сети', e.details);
  }
  return json as T;
}

/** Вход: initData + отпечаток устройства → JWT. Повторяется при истечении токена. */
export async function login(): Promise<AuthResponse> {
  const device = demoMode ? undefined : await collectDevice();
  const r = await raw<AuthResponse & { deviceHash: string | null }>('POST', '/auth/telegram', { initData: tg?.initData ?? '', device });
  token = r.token;
  deviceId = r.deviceHash;
  safeStorage.set('fw.token', r.token);
  if (r.deviceHash) safeStorage.set('fw.dev', r.deviceHash);
  return r;
}

/**
 * Повтор после 401 (истёк JWT) безопасен только для чтения и запросов с ключом
 * идемпотентности: иначе подарок или платёж могли бы создаться дважды.
 */
function isReplaySafe(method: string, body: unknown): boolean {
  if (method === 'GET') return true;
  return Boolean(body && typeof body === 'object' && typeof (body as { key?: unknown }).key === 'string');
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  try {
    return await raw<T>(method, path, body);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && !path.startsWith('/auth')) {
      await login();
      if (isReplaySafe(method, body)) return raw<T>(method, path, body);
      throw new ApiError(401, 'RETRY', 'Сессия обновлена, повторите действие');
    }
    throw err;
  }
}

export const get = <T>(path: string) => api<T>('GET', path);

/** Тема оформления: публичный эндпоинт, грузится до входа. */
export async function fetchTheme(): Promise<unknown | null> {
  if (demoMode) return null;
  try {
    const res = await fetch('/api/theme');
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
export const post = <T>(path: string, body?: unknown) => api<T>('POST', path, body ?? {});
