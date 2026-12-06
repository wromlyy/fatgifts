import { useId, useState, type FormEvent } from 'react';
import { ArrowLeft, CaretRight, ChatCircleText, Gift, Info, ShieldCheck } from '@phosphor-icons/react';
import { GiftShopSheet } from './GiftShopSheet';
import { GlassButton, GlassSheet, Skeleton } from '../ui/glass';
import { Avatar, Stat } from '../ui/common';
import { useProfile, useWheel } from '../hooks';
import { post } from '../lib/api';
import { dateRu } from '../lib/format';
import { errorText, useApp } from '../store';

/** Профиль (открывается по аватару): карточка игрока, статистика, поддержка, вход в админку. */
export function ProfileScreen() {
  const profile = useProfile();
  const wheel = useWheel();
  const setTab = useApp((s) => s.setTab);
  const [supportOpen, setSupportOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const p = profile.data;

  if (!p) {
    return (
      <div aria-busy="true">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="mt-4 h-40 w-full" />
      </div>
    );
  }
  const name = p.me.firstName || p.me.username || 'Игрок';

  return (
    <>
      <button type="button" onClick={() => setTab('wheel')} className="mb-2 flex min-h-[44px] items-center gap-1 text-[17px] text-[var(--link)]">
        <ArrowLeft size={20} aria-hidden />Колесо
      </button>
      <div className="flex flex-col items-center pb-4 text-center">
        <span className="rounded-full" style={{ boxShadow: '0 0 0 3px #000, 0 0 0 5px #3390EC' }}>
          <Avatar name={name} photo={p.me.photoUrl} id={p.me.telegramId} size={96} />
        </span>
        <h1 className="mt-3 text-[24px] font-bold">{name}</h1>
        <p className="text-[15px] text-muted">{p.me.username ? `@${p.me.username} · ` : ''}с нами с {dateRu(p.me.createdAt)}</p>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Stat label="прокрутов" value={p.me.totalSpins} />
        <Stat label="выигрышей" value={p.me.totalWins} />
        <Stat label="подарков" value={p.giftWins} />
        <Stat label="дней серии" value={p.me.streakDays} />
        <Stat label="друзей" value={p.me.friendsTotal} />
        <Stat label="Stars" value={p.me.starsSpent} />
      </div>

      <div className="section mt-5">
        <button type="button" className="cell w-full text-left" onClick={() => setShopOpen(true)}>
          <span className="sq sq-green" aria-hidden><Gift size={18} weight="bold" /></span>
          <span className="t">Магазин подарков за звёзды</span>
          <CaretRight size={16} className="text-muted" aria-hidden />
        </button>
        <button type="button" className="cell w-full text-left" onClick={() => setRulesOpen(true)}>
          <span className="sq sq-cyan" aria-hidden><Info size={18} weight="bold" /></span>
          <span className="t">Правила</span>
          <CaretRight size={16} className="text-muted" aria-hidden />
        </button>
        <button type="button" className="cell w-full text-left" onClick={() => setSupportOpen(true)}>
          <span className="sq sq-blue" aria-hidden><ChatCircleText size={18} weight="bold" /></span>
          <span className="t">Написать в поддержку</span>
          <CaretRight size={16} className="text-muted" aria-hidden />
        </button>
        {p.me.isAdmin && (
          <button type="button" className="cell w-full text-left" onClick={() => window.location.assign('./admin/')}>
            <span className="sq sq-green" aria-hidden><ShieldCheck size={18} weight="bold" /></span>
            <span className="t">Админ-панель</span>
            <CaretRight size={16} className="text-muted" aria-hidden />
          </button>
        )}
      </div>
      <p className="foot-note">История выводов подарков — во вкладке «Инвентарь».</p>
      <SupportSheet open={supportOpen} onClose={() => setSupportOpen(false)} />
      <GiftShopSheet open={shopOpen} onClose={() => setShopOpen(false)} />
      <GlassSheet open={rulesOpen} onClose={() => setRulesOpen(false)} title="Правила">
        <p className="whitespace-pre-line pb-2 text-[15px] leading-relaxed text-muted">{wheel.data?.rules}</p>
      </GlassSheet>
    </>
  );
}

function SupportSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const id = useId();
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<{ subject?: string; message?: string; form?: string }>({});
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (subject.trim().length < 2) next.subject = 'Укажите тему';
    if (message.trim().length < 5) next.message = 'Опишите вопрос подробнее';
    setErrors(next);
    if (next.subject || next.message) {
      document.getElementById(next.subject ? `${id}-s` : `${id}-m`)?.focus();
      return;
    }
    setBusy(true);
    try {
      await post('/support', { subject, message });
      setSent(true);
    } catch (err) {
      setErrors({ form: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassSheet open={open} onClose={onClose} title="Поддержка">
      <div aria-live="polite">{sent && <p className="section px-4 py-3 text-[#5fdc7e]">Обращение отправлено. Ответ придёт сообщением от бота.</p>}</div>
      {!sent && (
        <form onSubmit={submit} noValidate className="grid gap-3 pb-2">
          <div>
            <label htmlFor={`${id}-s`} className="mb-1.5 block text-[14px] font-semibold">Тема</label>
            <input id={`${id}-s`} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} aria-invalid={Boolean(errors.subject)} aria-describedby={errors.subject ? `${id}-se` : undefined} className="field" />
            {errors.subject && <p id={`${id}-se`} className="mt-1 text-[13px] text-danger">{errors.subject}</p>}
          </div>
          <div>
            <label htmlFor={`${id}-m`} className="mb-1.5 block text-[14px] font-semibold">Сообщение</label>
            <textarea id={`${id}-m`} value={message} onChange={(e) => setMessage(e.target.value)} rows={4} maxLength={2000} aria-invalid={Boolean(errors.message)} aria-describedby={errors.message ? `${id}-me` : undefined} className="field" />
            {errors.message && <p id={`${id}-me`} className="mt-1 text-[13px] text-danger">{errors.message}</p>}
          </div>
          {errors.form && <p className="text-[13px] text-danger">{errors.form}</p>}
          <GlassButton type="submit" variant="gold" disabled={busy}>Отправить</GlassButton>
        </form>
      )}
    </GlassSheet>
  );
}
