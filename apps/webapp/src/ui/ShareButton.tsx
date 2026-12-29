import { useState } from 'react';
import { ShareNetwork } from '@phosphor-icons/react';
import { haptic } from '../lib/tg';
import { canStory, shareGift } from '../lib/story';
import { errorText, useApp } from '../store';
import { GlassButton } from './glass';

/** «Поделиться в сторис» (или ссылкой в чат, если Telegram старый). */
export function ShareButton({ itemId, name, refLink }: { itemId: string; name: string; refLink: string }) {
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const share = async () => {
    setBusy(true);
    try {
      await shareGift(itemId, name, refLink);
    } catch (err) {
      haptic.error();
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <GlassButton variant="tint" disabled={busy} onClick={() => void share()}>
      <ShareNetwork size={20} weight="fill" aria-hidden />
      {busy ? 'Рисуем картинку…' : canStory() ? 'Поделиться в сторис' : 'Поделиться'}
    </GlassButton>
  );
}
