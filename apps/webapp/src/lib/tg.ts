/**
 * Обёртка над Telegram WebApp SDK. Вне Telegram (браузер, превью) все методы
 * безопасно ничего не делают, а isTelegram = false.
 */
interface HapticFeedback {
  impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
  notificationOccurred(type: 'error' | 'success' | 'warning'): void;
  selectionChanged(): void;
}

interface TgWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string; user?: { id: number; first_name?: string; username?: string; photo_url?: string; is_premium?: boolean; allows_write_to_pm?: boolean } };
  platform: string;
  version: string;
  colorScheme: 'light' | 'dark';
  themeParams: Record<string, string | undefined>;
  ready(): void;
  expand(): void;
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
  disableVerticalSwipes?(): void;
  openInvoice(url: string, cb?: (status: 'paid' | 'cancelled' | 'failed' | 'pending') => void): void;
  openTelegramLink(url: string): void;
  openLink(url: string): void;
  showAlert?(msg: string): void;
  shareToStory?(mediaUrl: string, params?: { text?: string; widget_link?: { url: string; name?: string } }): void;
  HapticFeedback?: HapticFeedback;
  BackButton?: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  isVersionAtLeast?(v: string): boolean;
  requestWriteAccess?(cb?: (granted: boolean) => void): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

export const tg: TgWebApp | undefined = typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;
export const isTelegram = Boolean(tg && tg.initData);

export function initTelegram() {
  if (!tg) return;
  tg.ready();
  tg.expand();
  try {
    tg.disableVerticalSwipes?.();
  } catch {
    /* старые клиенты */
  }
  // Telegram themeParams → CSS-переменные (используем только как вспомогательные).
  const root = document.documentElement;
  for (const [k, v] of Object.entries(tg.themeParams ?? {})) {
    if (v) root.style.setProperty(`--tg-${k.replace(/_/g, '-')}`, v);
  }
}

/** Меню по долгому нажатию (адрес картинки, «открыть ссылку») и перетаскивание картинок отключены везде, кроме полей ввода и ключей. */
export function blockHoldMenu() {
  const block = (e: Event) => {
    if (!(e.target instanceof Element && e.target.closest('input, textarea, .mono'))) e.preventDefault();
  };
  document.addEventListener('contextmenu', block);
  document.addEventListener('dragstart', block);
}

/** Шапка и подложка Telegram в цвет открытой вкладки. */
export function setChrome(color: string) {
  try {
    tg?.setHeaderColor?.(color);
    tg?.setBackgroundColor?.(color);
  } catch {
    /* старые клиенты */
  }
}

let writeAsked = false;
/** Системное окно Telegram «Разрешить боту писать вам». Раз за запуск, пока игрок не разрешил. */
export function askWriteAccess() {
  if (writeAsked || !isTelegram || !tg?.requestWriteAccess || !tg.isVersionAtLeast?.('6.9')) return;
  if (tg.initDataUnsafe.user?.allows_write_to_pm) return;
  writeAsked = true;
  try {
    tg.requestWriteAccess();
  } catch {
    /* окно не поддерживается клиентом */
  }
}

let lastTick = 0;
export const haptic = {
  /** «Тик» сегмента: не чаще раза в 35 мс, чтобы не забивать Taptic Engine. */
  tick() {
    const now = performance.now();
    if (now - lastTick < 35) return;
    lastTick = now;
    tg?.HapticFeedback?.selectionChanged();
  },
  light: () => tg?.HapticFeedback?.impactOccurred('light'),
  impact: () => tg?.HapticFeedback?.impactOccurred('heavy'),
  success: () => tg?.HapticFeedback?.notificationOccurred('success'),
  error: () => tg?.HapticFeedback?.notificationOccurred('error'),
  warning: () => tg?.HapticFeedback?.notificationOccurred('warning'),
};

export function openInvoice(url: string): Promise<'paid' | 'cancelled' | 'failed' | 'pending'> {
  return new Promise((resolve) => {
    if (!tg) {
      window.open(url, '_blank', 'noopener');
      resolve('pending');
      return;
    }
    tg.openInvoice(url, resolve);
  });
}

export function openTgLink(url: string) {
  if (tg && /^https:\/\/t\.me\//.test(url)) tg.openTelegramLink(url);
  else if (tg) tg.openLink(url);
  else window.open(url, '_blank', 'noopener');
}
