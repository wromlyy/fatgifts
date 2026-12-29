import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Check, Flame, Megaphone, ShoppingBag, Tag, UsersThree, type Icon } from '@phosphor-icons/react';
import { GlassButton, Skeleton } from '../ui/glass';
import { EmptyState, ScreenHeader, SpinIcon, StarIcon, StreakDays } from '../ui/common';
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
        <StarIcon size={15} />
        +{coins} {plural(coins, 'звезда', 'звезды', 'звёзд')}
      </span>,
    );
  }
  if (spins > 0) {
    parts.push(
      <span key="s" className="inline-flex items-center gap-0.5">
        <SpinIcon size={15} />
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

const KIND: Record<string, Icon> = { DAILY: CalendarCheck, SUBSCRIBE: Megaphone, INVITE: UsersThree, STREAK: Flame, PURCHASE: ShoppingBag };

/** Вкладка «Задания»: серия дней, карточки заданий и промокод. */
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
  // Серия показана отдельной карточкой с огоньками; длинная (больше 10 дней) — обычным заданием.
  const streak = list.find((t) => t.kind === 'STREAK' && !t.done && t.target > 1 && t.target <= 10);
  const open = list.filter((t) => !t.done && t !== streak);
  const done = list.filter((t) => t.done);
  return (
    <>
      <ScreenHeader title="Задания" coins={me?.coins} />
      {tasks.isLoading && <Skeleton className="h-60 w-full" />}
      {tasks.data && !streak && open.length === 0 && <div className="section"><EmptyState title="Все задания выполнены" text="Новые появятся завтра" /></div>}
      {streak && (
        <div className="paper mb-2.5 rounded-[32px] p-4 shadow-[0_14px_24px_rgba(0,0,0,0.2)]">
          <div className="mb-3.5 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="fatter text-[23px]">{streak.title}</h2>
              <RewardLine coins={streak.rewardCoins} spins={streak.rewardSpins} />
            </div>
            {streak.claimable && <GlassButton size="sm" variant="gold" disabled={busy === streak.id} onClick={() => claim(streak.id)}>Забрать</GlassButton>}
          </div>
          <StreakDays days={streak.progress} target={streak.target} />
        </div>
      )}
      <div className="grid gap-2.5">
        {open.map((t) => {
          const IconC = KIND[t.kind] ?? Tag;
          return (
            <div key={t.id} className="section p-3">
              <div className="flex items-center gap-3">
                <span className="sq !h-[50px] !w-[50px]" aria-hidden><IconC size={28} weight="fill" /></span>
                <span className="min-w-0 flex-1">
                  <span className="mb-0.5 block text-[16px] font-bold leading-tight">{t.title}</span>
                  <RewardLine coins={t.rewardCoins} spins={t.rewardSpins} />
                </span>
                {t.claimable ? (
                  <GlassButton size="sm" variant="gold" disabled={busy === t.id} onClick={() => claim(t.id)}>Забрать</GlassButton>
                ) : t.url ? (
                  <GlassButton size="sm" variant="tint" onClick={() => openTgLink(t.url!)}>Открыть</GlassButton>
                ) : t.target > 1 ? (
                  <span className="fat shrink-0 pr-1 text-[17px] tabular">{t.progress} из {t.target}</span>
                ) : null}
              </div>
              {t.target > 1 && (
                <span className="bar mt-3" role="progressbar" aria-label={`Прогресс: ${t.progress} из ${t.target}`} aria-valuenow={t.progress} aria-valuemin={0} aria-valuemax={t.target}>
                  <i style={{ width: `${Math.min(100, (t.progress / t.target) * 100)}%` }} />
                </span>
              )}
            </div>
          );
        })}
      </div>
      {done.length > 0 && (
        <>
          <div className="sec-hd"><h2>Выполнено</h2><span>{done.length}</span></div>
          <div className="section">
            {done.map((t) => (
              <div key={t.id} className="cell">
                <span className="sq" aria-hidden><Check size={24} weight="bold" /></span>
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
      <div aria-live="polite">{done && <p className="section px-4 py-3 text-success">{done}</p>}</div>
      {!done && (
        <form onSubmit={submit} noValidate className="section p-2.5">
          <label htmlFor={id} className="sr-only">Промокод</label>
          <div className="flex gap-2">
            <input id={id} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Введите код" autoComplete="off" autoCapitalize="characters" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-err` : undefined} className="field min-w-0 flex-1 uppercase tracking-wide placeholder:normal-case placeholder:tracking-normal" />
            <GlassButton type="submit" variant="tint" disabled={busy}>Применить</GlassButton>
          </div>
          {error && <p id={`${id}-err`} className="mt-1.5 text-[13px] text-danger">{error}</p>}
        </form>
      )}
    </div>
  );
}
