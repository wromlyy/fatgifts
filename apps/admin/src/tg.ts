/** Telegram WebApp внутри админки (если открыта кнопкой от бота). Вне Telegram — null. */
interface AdminTg {
  initData: string;
  initDataUnsafe?: { user?: { first_name?: string; username?: string } };
  ready(): void;
  expand(): void;
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
  close?(): void;
}

export const tg: AdminTg | null = (() => {
  const w = (window as unknown as { Telegram?: { WebApp?: AdminTg } }).Telegram?.WebApp;
  return w && w.initData ? w : null;
})();

export function initTelegram() {
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    tg.setHeaderColor?.('#10141C');
    tg.setBackgroundColor?.('#10141C');
  } catch {
    /* старые клиенты */
  }
}
