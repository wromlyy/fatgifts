import { post } from './api';
import { openTgLink, tg } from './tg';

/** Сторис из Mini App есть с Telegram 7.8; в старых клиентах и браузере отправляем ссылку в чат. */
export const canStory = () => Boolean(tg?.shareToStory && tg.isVersionAtLeast?.('7.8'));

/** Открыть редактор сторис с картинкой подарка. Публикует сам игрок. */
export async function shareGift(itemId: string, name: string, refLink: string) {
  if (!canStory()) {
    openTgLink(`https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${encodeURIComponent(`Мой подарок: ${name}`)}`);
    return;
  }
  const s = await post<{ url: string; text: string; refLink: string }>(`/inventory/${itemId}/story`);
  // Кликабельная ссылка в сторис доступна только с Telegram Premium, у остальных она остаётся в подписи.
  const premium = tg!.initDataUnsafe.user?.is_premium;
  tg!.shareToStory!(s.url, { text: s.text, ...(premium ? { widget_link: { url: s.refLink, name: 'Крутить колесо' } } : {}) });
}
