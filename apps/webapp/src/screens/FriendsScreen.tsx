import { Sticker } from '../ui/Sticker';
import { useState } from 'react';
import { Check, Copy, ShareNetwork } from '@phosphor-icons/react';
import { GlassButton, Skeleton } from '../ui/glass';
import { Avatar, EmptyState, Stat } from '../ui/common';
import { useReferrals } from '../hooks';
import { haptic, openTgLink } from '../lib/tg';
import { plural } from '../lib/format';
import { useApp } from '../store';

/** «Друзья»: подарки-стикеры, ссылка, «Поделиться» и топ недели. */
export function FriendsScreen() {
  const refs = useReferrals();
  const toast = useApp((s) => s.toast);
  const [copied, setCopied] = useState(false);
  const r = refs.data;

  const copy = async () => {
    if (!r) return;
    try {
      await navigator.clipboard.writeText(r.refLink);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = r.refLink;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    haptic.success();
    setCopied(true);
    toast('Ссылка скопирована', 'success');
    setTimeout(() => setCopied(false), 1800);
  };

  const invite = () => {
    if (!r) return;
    openTgLink(`https://t.me/share/url?url=${encodeURIComponent(r.refLink)}&text=${encodeURIComponent('Крути колесо и забирай подарки Telegram')}`);
  };

  return (
    <>
      <div className="pb-4 text-center">
        <div className="relative mx-auto h-[176px] max-w-[340px]" aria-hidden>
          <Sticker src="./prizes/rose.webp" size={104} alt="" className="absolute left-[4%] top-[50px] w-[104px] -rotate-12" />
          <Sticker src="./prizes/heart.webp" size={104} alt="" className="absolute right-[4%] top-[50px] w-[104px] rotate-12" />
          <Sticker src="./prizes/bear.webp" size={164} kind="big" alt="" className="absolute left-1/2 top-0 w-[164px] -translate-x-1/2" />
        </div>
        <h1 className="fatter mt-3 text-[36px]">Зовите друзей</h1>
        <p className="mx-auto mt-2 max-w-[34ch] text-[16px] leading-snug">Друг получает прокрут после проверки, а вы — когда он впервые крутит колесо.</p>
      </div>

      <div className="flex gap-2.5">
        <GlassButton variant="gold" size="lg" className="flex-1" onClick={invite} disabled={!r}>
          <ShareNetwork size={22} weight="fill" /> Поделиться
        </GlassButton>
        <GlassButton variant="tint" size="lg" className="w-[60px] !px-0" onClick={copy} disabled={!r} aria-label="Копировать ссылку">
          {copied ? <Check size={24} weight="bold" /> : <Copy size={24} weight="fill" />}
        </GlassButton>
      </div>
      <button type="button" onClick={copy} disabled={!r} className="section mt-2.5 block w-full px-[18px] py-3 text-left">
        <span className="block text-[13px] text-muted">Ваша ссылка</span>
        {r ? <span className="block truncate text-[15px] font-semibold">{r.refLink}</span> : <Skeleton className="mt-1 h-5 w-3/4" />}
      </button>

      <div className="mt-2.5 grid grid-cols-3 gap-2">
        <Stat label="приглашено" value={r?.invited ?? 0} />
        <Stat label="активных" value={r?.active ?? 0} />
        <Stat label="на проверке" value={r?.pending ?? 0} />
      </div>

      <div className="sec-hd"><h2>Топ недели</h2><span>по приглашениям</span></div>
      <div className="section">
        {!r && <Skeleton className="m-4 h-24" />}
        {r && r.weekTop.length === 0 && <EmptyState title="Пока пусто" text="Пригласите первого друга — и вы в топе" />}
        {r?.weekTop.map((t, i) => (
          <div key={t.maskedName + i} className="cell">
            <Avatar name={t.maskedName} id={t.maskedName} size={40} />
            <span><span className="t">{t.maskedName}</span><span className="s">{t.count} {plural(t.count, 'друг', 'друга', 'друзей')}</span></span>
            <span className={`place${i < 3 ? ` place-${i + 1}` : ''}`}>{i + 1}</span>
          </div>
        ))}
      </div>
    </>
  );
}
