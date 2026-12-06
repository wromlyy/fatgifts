import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Check, Flame, Megaphone, ShoppingBag, Tag, UsersThree, type Icon } from '@phosphor-icons/react';
import { GlassButton, Skeleton } from '../ui/glass';
import { EmptyState, ScreenHeader, SpinIcon, StarIcon } from '../ui/common';
import { useMe, useTasks } from '../hooks';
import { post } from '../lib/api';
import { haptic, openTgLink } from '../lib/tg';
import { errorText, useApp } from '../store';
import { plural } from '../lib/format';

const reward = (coins: number, spins: number) =>
  [coins ? `+${coins} ${plural(coins, 'звезда', 'звезды', 'звёзд')}` : '', spins ? `+${spins} ${plural(spins, 'прокрут', 'прокрута', 'прокрутов')}` : ''].filter(Boolean).join(' и ');

/** Награда с правильными иконками: звезда для coins, прокрут для spins (как выбрано в админке). */
function RewardLine({ coins, spins }: { coins: number; spins: number }) {
  const parts: ReactNode[] = [];
  if (coins > 0) {
    parts.push(
      <span key="c" className="inline-flex items-center gap-0.5">
        <StarIcon size={13} />
        +{coins} {plural(coins, 'звезда', 'звезды', 'звёзд')}
      </span>,
    );
  }
  if (spins > 0) {
    parts.push(
      <span key="s" className="inline-flex items-center gap-0.5">
        <SpinIcon size={13} />
        +{spins} {plural(spins, 'прокрут', 'прокрута', 'прокрутов')}
      </span>,
    );
  }
  if (!parts.length) return <span className="s text-muted">—</span>;
  return (
    <span className="s !inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold text-[var(--star-text)]">
      {parts.map((p, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span className="font-normal text-muted">и</span>}
          {p}
        </span>
      ))}
    </span>
  );
}

const KIND: Record<string, [Icon, string]> = {
  DAILY: [CalendarCheck, 'sq-gold'],
  SUBSCRIBE: [Megaphone, 'sq-blue'],
  INVITE: [UsersThree, 'sq-green'],
  STREAK: [Flame, 'sq-orange'],
  PURCHASE: [ShoppingBag, 'sq-pink'],
};

/** Вкладка «Задания»: список в духе настроек Telegram + промокод. */
export function TasksScreen() {
  const me = useMe().data;
  const tasks = useTasks();
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState<string | null>(null);

  const claim = async (id: string) => {
    setBusy(id);
    try {
      const r = await post<{ coins: number; spins: number }>(`/tasks/${id}/claim`);
      haptic.success();
      toast(`Получено: ${reward(r.coins, r.spins)}`, 'success');
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      haptic.error();
      toast(errorText(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const list = tasks.data ?? [];
  const open = list.filter((t) => !t.done);
  const done = list.filter((t) => t.done);
  return (
    <>
      <ScreenHeader title="Задания" coins={me?.coins} />
      {tasks.isLoading && <Skeleton className="h-60 w-full" />}
      {tasks.data && open.length === 0 && <div className="section"><EmptyState title="Все задания выполнены" text="Новые появятся завтра" /></div>}
      {open.length > 0 && (
        <div className="section">
          {open.map((t) => {
            const [IconC, tone] = KIND[t.kind] ?? [Tag, 'sq-gray'];
            return (
              <div key={t.id} className="cell">
                <span className={`sq ${tone}`} aria-hidden><IconC size={18} weight="bold" /></span>
                <span className="min-w-0">
                  <span className="t">{t.title}</span>
                  <RewardLine coins={t.rewardCoins} spins={t.rewardSpins} />
                  {t.target > 1 && (
                    <span className="mt-1.5 block">
                      <span className="block h-1 overflow-hidden rounded bg-[#3a3a3c]" role="progressbar" aria-label={`Прогресс: ${t.progress} из ${t.target}`} aria-valuenow={t.progress} aria-valuemin={0} aria-valuemax={t.target}>
                        <i className="block h-full rounded bg-[#3390ec]" style={{ width: `${Math.min(100, (t.progress / t.target) * 100)}%` }} />
                      </span>
                    </span>
                  )}
                </span>
                {t.claimable ? (
                  <GlassButton size="sm" variant="gold" className="rounded-full" disabled={busy === t.id} onClick={() => claim(t.id)}>Забрать</GlassButton>
                ) : t.url ? (
                  <GlassButton size="sm" variant="tint" className="rounded-full" onClick={() => openTgLink(t.url!)}>Открыть</GlassButton>
                ) : t.target > 1 ? (
                  <span className="v tabular">{t.progress}/{t.target}</span>
                ) : (
                  <span />
                )}
              </div>
            );
          })}
        </div>
      )}
      {done.length > 0 && (
        <>
          <div className="sec-hd"><h2>Выполнено</h2><span>{done.length}</span></div>
          <div className="section">
            {done.map((t) => (
              <div key={t.id} className="cell">
                <span className="sq sq-green" aria-hidden><Check size={18} weight="bold" /></span>
                <span className="t text-muted">{t.title}</span>
                <span className="sr-only">Выполнено</span>
              </div>
            ))}
          </div>
        </>
      )}
      <p className="foot-note">Задания обновляются каждый день.</p>
      <PromoForm />
    </>
  );
}

function PromoForm() {
  const id = useId();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('Введите промокод');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ coins: number; spins: number }>('/promo', { code });
      haptic.success();
      setDone(`Промокод активирован: ${reward(r.coins, r.spins)}`);
      qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      haptic.error();
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-6">
      <div className="sec-hd !mt-0"><h2>Промокод</h2></div>
      <div aria-live="polite">{done && <p className="section px-4 py-3 text-[#5fdc7e]">{done}</p>}</div>
      {!done && (
        <form onSubmit={submit} noValidate className="section p-3">
          <label htmlFor={id} className="sr-only">Промокод</label>
          <div className="flex gap-2">
            <input id={id} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Введите код" autoComplete="off" autoCapitalize="characters" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-err` : undefined} className="field min-w-0 flex-1 uppercase tracking-wide" />
            <GlassButton type="submit" variant="tint" disabled={busy}>Применить</GlassButton>
          </div>
          {error && <p id={`${id}-err`} className="mt-1.5 text-[13px] text-danger">{error}</p>}
        </form>
      )}
    </div>
  );
}
