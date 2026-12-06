import { useState } from 'react';
import { Check, Copy, ShareNetwork, UsersThree } from '@phosphor-icons/react';
import { GlassButton, Skeleton } from '../ui/glass';
import { Avatar, EmptyState, Stat } from '../ui/common';
import { useReferrals } from '../hooks';
import { haptic, openTgLink } from '../lib/tg';
import { plural } from '../lib/format';
import { useApp } from '../store';

/** «Друзья»: как страница приглашения в Telegram — иллюстрация, ссылка, две кнопки, топ недели. */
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
      <div className="px-2 pb-5 pt-2 text-center">
        <div className="mx-auto mb-4 grid h-[100px] w-[100px] place-items-center rounded-full text-white" style={{ background: 'radial-gradient(circle at 30% 25%, #6bc1ff, #3390ec 55%, #1f5fc4)', boxShadow: '0 14px 40px rgba(51,144,236,0.45)' }}>
          <UsersThree size={52} weight="fill" aria-hidden />
        </div>
        <h1 className="text-[26px] font-bold tracking-tight">Зовите друзей</h1>
        <p className="mx-auto mt-1.5 max-w-[32ch] text-[15px] text-muted">Друг получает прокрут после проверки, а вы — когда он впервые крутит колесо.</p>
      </div>

      <div className="section">
        <div className="px-4 py-3">
          <span className="block text-[14px] text-muted">Ваша ссылка</span>
          {r ? <code className="block truncate font-mono text-[14px]">{r.refLink}</code> : <Skeleton className="mt-1 h-5 w-3/4" />}
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2.5">
        <GlassButton variant="tint" onClick={copy} disabled={!r}>
          {copied ? <Check size={18} weight="bold" /> : <Copy size={18} />} Копировать
        </GlassButton>
        <GlassButton variant="gold" onClick={invite} disabled={!r}>
          <ShareNetwork size={18} weight="bold" /> Поделиться
        </GlassButton>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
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
            {i < 3 ? <span className={`place place-${i + 1}`}>{i + 1}</span> : <span className="v tabular">{i + 1}</span>}
          </div>
        ))}
      </div>
    </>
  );
}
