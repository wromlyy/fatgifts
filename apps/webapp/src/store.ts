import { create } from 'zustand';
import { parseGiveawayStartParam, type ChannelGateDto } from '@fw/shared';
import { ApiError } from './lib/api';
import { applyTone, currentSeason } from './lib/season';
import { tg } from './lib/tg';

export type Tab = 'games' | 'wheel' | 'giveaways' | 'tasks' | 'friends' | 'inventory' | 'profile';

/** Открытая игра на вкладке «Игры»; null — лобби с баннерами. */
export type Game = 'road' | 'arena' | 'upgrade' | 'mines';

export type TopupTab = 'balance' | 'spins';

interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

interface AppState {
  tab: Tab;
  setTab(t: Tab): void;
  /** Открытый розыгрыш (карточка поверх вкладки «Розыгрыши»). */
  giveawayId: string | null;
  openGiveaway(id: string | null): void;

  game: Game | null;
  openGame(g: Game | null): void;

  /** Праздничная тема (id или none). */
  season: string;
  setSeason(id: string): void;

  /** Шторка пополнения баланса. */
  /** Окно оплаты и его вкладка: баланс или премиум-крутки. */
  topup: TopupTab | null;
  setTopup(tab: TopupTab | null): void;

  captcha: { reason: string; resolve(ok: boolean): void } | null;
  requestCaptcha(reason: string): Promise<boolean>;
  closeCaptcha(ok: boolean): void;

  gate: { data: ChannelGateDto; resolve(ok: boolean): void } | null;
  requestGate(data: ChannelGateDto): Promise<boolean>;
  closeGate(ok: boolean): void;

  toasts: Toast[];
  toast(text: string, tone?: Toast['tone']): void;
}

let toastId = 0;

const TABS: Tab[] = ['wheel', 'games', 'giveaways', 'tasks', 'friends', 'inventory', 'profile'];
/**
 * Стартовый экран: ?tab=giveaways&gw=<id> (кнопка из рассылки бота) или
 * start_param `gw_<id>` (ссылка t.me/bot?startapp=gw_<id>).
 */
const initial = (() => {
  try {
    const q = new URLSearchParams(window.location.search);
    const start = tg?.initDataUnsafe?.start_param || q.get('tgWebAppStartParam') || '';
    const gw = q.get('gw') ?? (parseGiveawayStartParam(start)?.id ?? null);
    const t = q.get('tab') as Tab | null;
    const startTab = /^tab_([a-z]+)$/.exec(start)?.[1] as Tab | undefined;
    const tab = t && TABS.includes(t) ? t : startTab && TABS.includes(startTab) ? startTab : 'wheel';
    return { tab: gw ? 'giveaways' : tab, gw } as { tab: Tab; gw: string | null };
  } catch {
    return { tab: 'wheel' as Tab, gw: null };
  }
})();

export const useApp = create<AppState>((set, get) => ({
  tab: initial.tab,
  setTab: (tab) => set({ tab, giveawayId: null, game: null }),
  giveawayId: initial.gw,
  openGiveaway: (giveawayId) => set({ giveawayId, ...(giveawayId ? { tab: 'giveaways' as Tab } : {}) }),

  game: null,
  openGame: (game) => set({ game }),

  season: currentSeason(),
  setSeason: (id) => {
    applyTone({ season: id });
    set({ season: currentSeason() });
  },

  topup: null,
  setTopup: (topup) => set({ topup }),

  captcha: null,
  requestCaptcha: (reason) =>
    new Promise<boolean>((resolve) => {
      get().captcha?.resolve(false);
      set({ captcha: { reason, resolve } });
    }),
  closeCaptcha: (ok) => {
    get().captcha?.resolve(ok);
    set({ captcha: null });
  },

  gate: null,
  requestGate: (data) =>
    new Promise<boolean>((resolve) => {
      get().gate?.resolve(false);
      set({ gate: { data, resolve } });
    }),
  closeGate: (ok) => {
    get().gate?.resolve(ok);
    set({ gate: null });
  },

  toasts: [],
  toast: (text, tone = 'info') => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 3200);
  },
}));

/**
 * Выполнить действие; при CAPTCHA_REQUIRED / CHANNELS_REQUIRED показать
 * нужный экран и повторить действие после успеха (не более 2 раз).
 */
export async function guarded<T>(fn: () => Promise<T>, attempt = 0): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof ApiError) || attempt >= 2) throw err;
    const app = useApp.getState();
    if (err.code === 'CAPTCHA_REQUIRED') {
      const reason = (err.details as { reason?: string } | undefined)?.reason ?? 'SUSPICIOUS';
      if (await app.requestCaptcha(reason)) return guarded(fn, attempt + 1);
    }
    if (err.code === 'CHANNELS_REQUIRED' && err.details) {
      if (await app.requestGate(err.details as ChannelGateDto)) return guarded(fn, attempt + 1);
    }
    throw err;
  }
}

export function errorText(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return 'Нет соединения. Попробуйте ещё раз';
}
