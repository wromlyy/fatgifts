import { useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { errText, get } from './api';

export const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 0, refetchOnWindowFocus: false } } });

type ToastMsg = { text: string; bad?: boolean } | null;
const listeners = new Set<(m: ToastMsg) => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string, bad = false) {
  listeners.forEach((l) => l({ text, bad }));
  clearTimeout(timer);
  timer = setTimeout(() => listeners.forEach((l) => l(null)), 3500);
}
export function subscribeToast(fn: (m: ToastMsg) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export const useGet = <T,>(path: string, enabled = true, refetchMs?: number) => useQuery({ queryKey: [path], queryFn: () => get<T>(path), enabled, refetchInterval: refetchMs });

/** Обёртка действия: busy-флаг, тост результата, инвалидация запросов. */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const run = async <T,>(fn: () => Promise<T>, ok?: string, invalidate: string[] = []): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (ok) toast(ok);
      for (const k of invalidate) await qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(k) });
      return r;
    } catch (e) {
      if ((e as { code?: string }).code !== 'CANCELLED') toast(errText(e), true);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

export const userLabel = (u?: { telegramId?: string; username?: string | null } | null) => (u ? (u.username ? `@${u.username}` : u.telegramId ?? '—') : '—');
