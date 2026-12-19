import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Clock, Flame, Info, Plus } from '@phosphor-icons/react';
import type { FeedItemDto, MeDto, PrizeDto, SpinResultDto, StarPackageDto } from '@fw/shared';
import { GlassButton, GlassModal, GlassSheet, Skeleton } from '../ui/glass';
import { GoldBurst } from '../ui/motion';
import { Avatar, NftAttrs, PrizeImage, StarIcon, tintOf } from '../ui/common';
import { CapsCard } from './CapsCard';
import { LoseSheet } from './LoseSheet';
import { Wheel, type WheelHandle } from '../wheel/Wheel';
import { serverNow, setMe, useFeed, useMe, useNow, useWheel } from '../hooks';
import { demoMode, get, post, randomKey, ApiError } from '../lib/api';
import { haptic, openInvoice, openTgLink } from '../lib/tg';
import { countdown, plural } from '../lib/format';
import { errorText, guarded, useApp } from '../store';

const FREE_PERIOD_MS = 24 * 3600_000;

export function WheelScreen() {
  const me = useMe().data;
  const wheel = useWheel();
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const setTab = useApp((s) => s.setTab);
  const wheelRef = useRef<WheelHandle>(null);
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<SpinResultDto | null>(null);
  const [buyOpen, setBuyOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [, setFreeTick] = useState(0);
  // Режим «два колеса»: какое колесо открыто (у каждого свои призы и своя кнопка).
  const [view, setView] = useState<'regular' | 'premium'>('regular');
  const dual = Boolean(wheel.data?.premiumSectors?.length);
  const shown = dual && view === 'premium' ? wheel.data!.premiumSectors! : wheel.data?.sectors ?? [];

  // Призы колеса — уникальные подарки с секторов (без «Мимо»), от дорогих к дешёвым.
  const prizes = useMemo(() => {
    const map = new Map<string, PrizeDto>();
    for (const s of shown) if (s.prize.type !== 'EMPTY') map.set(s.prize.id, s.prize);
    return [...map.values()].sort((a, b) => b.coinValue - a.coinValue);
  }, [shown]);

  if (!me || !wheel.data) return <WheelSkeleton />;

  const freeAt = me.nextFreeSpinAt ? new Date(me.nextFreeSpinAt).getTime() : 0;
  const freeReady = me.freeSpinAvailable || (freeAt > 0 && freeAt <= serverNow());
  // Обычные крутки: бесплатная раз в 24 часа + бонусные (задания, друзья). Премиум — купленные за Stars, шанс ×N.
  const regularLeft = Math.max(0, me.spinsBalance - me.paidSpins);
  const canRegular = freeReady || regularLeft > 0;
  // Премиум-крутка: купленная за Stars или за звёзды с баланса (цена — в админке).
  const coinPrice = me.ui.premiumSpinCoins;
  const canPremium = me.paidSpins > 0 || (coinPrice > 0 && me.coins >= coinPrice);
  const canSpin = canRegular || canPremium;

  const spin = async (mode: 'regular' | 'premium' = canRegular ? 'regular' : 'premium') => {
    if (spinning) return;
    if ((mode === 'premium' && !canPremium) || (mode === 'regular' && !canRegular && !canPremium)) {
      setBuyOpen(true);
      return;
    }
    if (mode === 'regular' && !canRegular) mode = 'premium';
    // Два колеса: крутится колесо этого вида крутки — переключаемся на него.
    if (dual && view !== mode) {
      setView(mode);
      await new Promise((r) => setTimeout(r, 60));
    }
    setSpinning(true);
    const key = randomKey();
    const request = guarded(() => post<SpinResultDto>('/spin', { key, mode }));
    try {
      await wheelRef.current?.spin(request.then((r) => r.sectorId));
      const r = await request;
      setMe(r.me);
      setResult(r);
      if (r.prize.type === 'EMPTY') haptic.warning();
      else haptic.success();
      for (const k of ['inventory', 'profile', 'feed', 'tasks']) qc.invalidateQueries({ queryKey: [k] });
    } catch (err) {
      haptic.error();
      if (err instanceof ApiError && (err.code === 'NO_SPINS' || err.code === 'NO_PREMIUM')) setBuyOpen(true);
      else toast(errorText(err), 'error');
      qc.invalidateQueries({ queryKey: ['me'] });
    } finally {
      setSpinning(false);
    }
  };

  const name = me.firstName || me.username || 'Игрок';
  return (
    <>
      <h1 className="sr-only">Колесо подарков</h1>
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={() => setTab('profile')} aria-label="Профиль" className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full">
          <span className="rounded-full" style={{ boxShadow: '0 0 0 2px #000, 0 0 0 3.5px #3390EC' }}>
            <Avatar name={name} photo={me.photoUrl} id={me.telegramId} size={44} />
          </span>
        </button>
        <div className="bal-pill flex-1 justify-between">
          <span className="seg">
            <span className="coin coin-star"><StarIcon size={18} /></span>
            <span><b className="tabular">{me.coins.toLocaleString('ru-RU')}</b><small>{plural(me.coins, 'звезда', 'звезды', 'звёзд')}</small></span>
          </span>
          <span className="div" aria-hidden />
          <span className="seg">
            <span className="coin coin-spin"><Spin18 /></span>
            <span><b className="tabular">{regularLeft + (freeReady ? 1 : 0)}{me.paidSpins > 0 && <span className="text-[var(--star-text)]"> +{me.paidSpins}⭐</span>}</b><small>{me.paidSpins > 0 ? 'обычн. + премиум' : plural(regularLeft + (freeReady ? 1 : 0), 'крутка', 'крутки', 'круток')}</small></span>
          </span>
          <button type="button" onClick={() => setBuyOpen(true)} aria-label="Купить прокруты за Telegram Stars" className="btn btn-primary h-11 w-11 shrink-0 rounded-full p-0">
            <Plus size={20} weight="bold" />
          </button>
        </div>
      </div>

      <LiveStrip streak={me.streakDays} />

      {dual && (
        <div className="seg-ctl mt-5" role="tablist" aria-label="Колесо">
          <button type="button" role="tab" aria-pressed={view === 'regular'} aria-selected={view === 'regular'} disabled={spinning} onClick={() => setView('regular')}>
            {wheel.data.wheels.regularTitle}
          </button>
          <button type="button" role="tab" aria-pressed={view === 'premium'} aria-selected={view === 'premium'} disabled={spinning} onClick={() => setView('premium')} style={view === 'premium' ? { background: 'linear-gradient(180deg,#FFE27A,#F5A300)', color: '#241600' } : undefined}>
            ⭐ {wheel.data.wheels.premiumTitle}
          </button>
        </div>
      )}

      <div className={dual ? 'mt-4' : 'mt-6'}>
        <Wheel key={dual ? view : 'one'} ref={wheelRef} sectors={shown} premium={dual && view === 'premium'} onHub={() => void spin(dual ? view : undefined)} hubDisabled={spinning} hubLabel={spinning ? '…' : 'Крутить'} />
      </div>

      <div className="mt-6 grid gap-2">
        {(!dual || view === 'regular') && (
        <GlassButton variant="gold" size="lg" className="w-full" disabled={spinning || !canRegular} onClick={() => void spin('regular')}>
          {spinning ? 'Крутится…' : freeReady ? 'Обычная крутка · бесплатно' : regularLeft > 0 ? `Обычная крутка · ${regularLeft}` : <>Бесплатная через <FreeSpinTimer until={freeAt} onReady={() => setFreeTick((n) => n + 1)} /></>}
        </GlassButton>
        )}
        {(!dual || view === 'premium') && (
        <button
          type="button"
          disabled={spinning}
          onClick={() => void spin('premium')}
          className="btn min-h-[54px] w-full gap-2 text-[17px] text-[#241600]"
          style={{ background: 'linear-gradient(180deg, #FFE27A, #F5A300)', boxShadow: '0 8px 24px rgba(245,163,0,0.35)' }}
        >
          <StarIcon size={20} />
          {me.paidSpins > 0
            ? `Премиум-крутка${dual ? '' : ` · шанс ×${me.paidMultiplier}`} · ${me.paidSpins}`
            : canPremium
              ? `Премиум-крутка за ${coinPrice} звёзд${dual ? '' : ` · шанс ×${me.paidMultiplier}`}`
              : `Купить премиум-крутки${dual ? '' : ` · шанс ×${me.paidMultiplier}`}`}
        </button>
        )}
        <p className="text-center text-[13px] text-muted">
          {dual
            ? view === 'regular'
              ? 'Обычное колесо — бесплатная крутка раз в 24 часа.'
              : `Премиум-колесо — дорогие подарки. Крутка — за Telegram Stars${coinPrice > 0 ? ` или ${coinPrice} звёзд с баланса` : ''}.`
            : `Обычная — бесплатно раз в 24 часа. Премиум — за Telegram Stars${coinPrice > 0 ? ` или ${coinPrice} звёзд с баланса` : ''}, шанс на подарки ×${me.paidMultiplier}.`}
        </p>
      </div>

      <div className="timer mt-2">
        <span className="sq sq-blue" aria-hidden><Clock size={18} weight="bold" /></span>
        <span className="min-w-0 flex-1">
          <small className="block text-[13px] text-muted">Следующий бесплатный</small>
          <b className="block text-[20px] font-bold tabular" aria-live="polite">{freeReady ? 'Доступен сейчас' : <FreeSpinTimer until={freeAt} onReady={() => setFreeTick((n) => n + 1)} />}</b>
        </span>
        {!freeReady && freeAt > 0 && <FreeRing until={freeAt} />}
      </div>

      {me.collectibles.length ? me.collectibles.map((c) => <CapsCard key={c.id} me={me} c={c} />) : null}

      <div className="sec-hd">
        <h2>Призы колеса</h2>
        <button type="button" className="flex min-h-[44px] items-center gap-1 text-[15px] text-[var(--link)]" onClick={() => setRulesOpen(true)}>
          <Info size={16} aria-hidden /> Правила
        </button>
      </div>
      <div className="gifts">
        {prizes.map((p) => (
          <div key={p.id} className="gcard">
            <PrizeImage prize={p} size={86} className="mx-auto !rounded-[10px]" />
            <span className="nm">{p.name}</span>
            {p.type === 'CAPS' ? (
              <span className="price !bg-[var(--btn-tint)] !text-[var(--link)]">{me.caps.target} = {me.caps.reward?.name ?? 'подарок'}</span>
            ) : (
              p.priceStars > 0 && <span className="price"><StarIcon size={13} />{p.priceStars}</span>
            )}
          </div>
        ))}
      </div>

      <ResultModal result={result && result.prize.type !== 'EMPTY' ? result : null} onClose={() => setResult(null)} onAgain={() => { setResult(null); void spin(); }} me={me} />
      <LoseSheet open={result?.prize.type === 'EMPTY'} onClose={() => setResult(null)} onAgain={() => { setResult(null); void spin(); }} me={me} />
      {/* canSpin: есть хоть какая-то крутка (для подсказок ниже) */}
      {!canSpin && <span className="sr-only">Круток нет — купите премиум-крутки или дождитесь бесплатной</span>}
      <BuySheet open={buyOpen} onClose={() => setBuyOpen(false)} packages={wheel.data.packages} multiplier={dual ? 1 : me.paidMultiplier} />
      <GlassSheet open={rulesOpen} onClose={() => setRulesOpen(false)} title="Правила">
        <p className="whitespace-pre-line pb-2 text-[15px] leading-relaxed text-muted">{wheel.data.rules}</p>
      </GlassSheet>
    </>
  );
}

function Spin18() {
  return (
    <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 3v6.5M12 14.5V21M3 12h6.5M14.5 12H21" />
    </svg>
  );
}

/** Лента «Сейчас выигрывают»: последние выигрыши, бесконечная прокрутка (SSE добавляет новые). */
function LiveStrip({ streak }: { streak: number }) {
  const feed = useFeed();
  const qc = useQueryClient();
  useEffect(() => {
    if (demoMode || typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/feed/stream');
    es.addEventListener('win', (e) => {
      try {
        const item = JSON.parse((e as MessageEvent).data) as FeedItemDto;
        qc.setQueryData<FeedItemDto[]>(['feed'], (list) => [item, ...(list ?? []).filter((x) => x.id !== item.id)].slice(0, 30));
      } catch {
        /* битое событие — пропускаем */
      }
    });
    return () => es.close();
  }, [qc]);
  // В ленте — только подарки: кепки и звёзды не показываем, чтобы не было шума.
  const items = (feed.data ?? []).filter((f) => !['EMPTY', 'CAPS', 'COINS'].includes(f.prize.type)).slice(0, 14);
  return (
    <>
      <div className="mb-2 flex items-center gap-2 px-0.5 text-[15px] font-semibold">
        <span className="live-dot" aria-hidden />
        Сейчас выигрывают
        {streak > 0 && (
          <span className="ml-auto inline-flex h-[30px] items-center gap-1 rounded-full bg-[rgba(255,159,10,0.14)] px-2.5 text-[14px] font-bold text-[#ff9f0a]" title="Серия дней">
            <Flame size={15} weight="fill" aria-hidden />
            {streak} {plural(streak, 'день', 'дня', 'дней')}
          </span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="section px-4 py-3 text-[14px] text-muted">Здесь появятся выигрыши игроков</p>
      ) : (
        <div className="strip" aria-label="Последние выигрыши">
          <div className="strip-track">
            {[...items, ...items].map((f, i) => (
              <div key={`${f.id}-${i}`} className="win-card" aria-hidden={i >= items.length || undefined}>
                <div className="gift-bd h-[50px]" style={{ ['--tint' as string]: tintOf(f.prize.slug) }}>
                  <img src={f.prize.imageUrl} alt={f.prize.name} width={44} height={44} className="gift-img h-11 w-11" loading="lazy" />
                </div>
                <span className="u">{f.maskedName}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function FreeSpinTimer({ until, onReady }: { until: number; onReady(): void }) {
  const now = useNow();
  const left = until - now;
  useEffect(() => {
    if (left <= 0) onReady();
  }, [left <= 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{countdown(left)}</>;
}

function FreeRing({ until }: { until: number }) {
  const now = useNow(5000);
  const ratio = Math.max(0, Math.min(1, (until - now) / FREE_PERIOD_MS));
  return (
    <svg viewBox="0 0 64 64" width={48} height={48} aria-hidden>
      <circle cx="32" cy="32" r="26" fill="none" stroke="#2c2c2e" strokeWidth="6" />
      <circle cx="32" cy="32" r="26" fill="none" stroke="#3390EC" strokeWidth="6" strokeLinecap="round" strokeDasharray="163.4" strokeDashoffset={(163.4 * ratio).toFixed(1)} transform="rotate(-90 32 32)" />
    </svg>
  );
}

/** «Напишите @username, чтобы получить подарок» — с кнопкой, открывающей чат. Имя и текст — из админки. */
export function ClaimNote({ me, textKey }: { me: MeDto; textKey: 'win.claim' | 'withdraw.claim' }) {
  const u = me.ui.contactUsername;
  const fallback = textKey === 'win.claim' ? 'Чтобы получить подарок, напишите любое сообщение {username}.' : 'Для вывода напишите любое сообщение {username}.';
  const [before, after] = (me.ui.texts[textKey] ?? fallback).split('{username}');
  return (
    <div className="mt-3 w-full rounded-[12px] bg-[rgba(51,144,236,0.14)] px-3 py-2.5 text-left text-[14px]">
      {before}
      <button type="button" className="font-semibold text-[var(--link)]" onClick={() => openTgLink(`https://t.me/${u.replace(/^@/, '')}`)}>{u}</button>
      {after}
    </div>
  );
}

function ResultModal({ result, onClose, onAgain, me }: { result: SpinResultDto | null; onClose(): void; onAgain(): void; me: MeDto }) {
  const empty = result?.prize.type === 'EMPTY';
  const caps = result?.prize.type === 'CAPS';
  const col = (result?.collectibleId && me.collectibles.find((c) => c.id === result.collectibleId)) || me.collectibles[0] || null;
  const canAgain = me.spinsBalance > 0 || me.freeSpinAvailable;
  return (
    <GlassModal open={Boolean(result)} onClose={onClose} title={empty ? 'В этот раз мимо' : 'Выигрыш'} hideTitle>
      {result && (
        <div className="relative text-center" role="status" aria-live="assertive">
          {!empty && <GoldBurst play />}
          <div className="relative flex flex-col items-center">
            {!empty && <PrizeImage prize={{ ...result.prize, imageUrl: caps && col ? col.iconUrl : result.prize.imageUrl }} size={120} glow className="mb-3" />}
            {result.prize.nft && <NftAttrs nft={result.prize.nft} className="mb-3" />}
            {empty ? (
              <>
                <p className="text-[19px] font-semibold">В этот раз мимо</p>
                <p className="mt-1 text-[14px] text-muted">Серия дней и задания дают больше прокрутов. Следующий может быть удачнее.</p>
              </>
            ) : (
              <>
                <p className="text-[19px] font-semibold">
                  {caps ? `+${result.capsAwarded} · ${col?.name ?? 'Кепки'}` : result.coinsAwarded ? `+${result.coinsAwarded} ${plural(result.coinsAwarded, 'звезда', 'звезды', 'звёзд')}` : `Вы выиграли: ${result.prize.name}`}
                </p>
                <p className="mt-1 text-[14px] text-muted">
                  {caps
                    ? col && col.count >= col.target
                      ? `Собрано ${col.count} из ${col.target} — заберите подарок «${col.reward?.name ?? ''}» под колесом!`
                      : col
                        ? `Собрано ${col.count} из ${col.target}. Ещё ${col.target - col.count} — и подарок «${col.reward?.name ?? ''}» ваш.`
                        : ''
                    : result.inventoryItemId
                      ? me.ui.texts['win.text'] ?? 'Подарок уже в инвентаре.'
                      : 'Звёзды уже на балансе.'}
                </p>
                {result.inventoryItemId && result.prize.withdrawable && me.ui.contactUsername && <ClaimNote me={me} textKey="win.claim" />}
              </>
            )}
          </div>
          <div className="relative mt-5 grid gap-2">
            {canAgain && <GlassButton variant="gold" onClick={onAgain}>Крутить ещё</GlassButton>}
            <GlassButton onClick={onClose}>Готово</GlassButton>
          </div>
        </div>
      )}
    </GlassModal>
  );
}

function BuySheet({ open, onClose, packages, multiplier }: { open: boolean; onClose(): void; packages: StarPackageDto[]; multiplier: number }) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const sel = packages.find((p) => p.id === picked) ?? packages.find((p) => p.badge) ?? packages[0];
  const buy = async (p: StarPackageDto) => {
    setBusy(p.id);
    try {
      const inv = await post<{ paymentId: string; link: string }>('/payments/invoice', { packageId: p.id });
      const status = await openInvoice(inv.link);
      if (status === 'paid') {
        haptic.success();
        toast('Оплата прошла, прокруты зачисляются', 'success');
        for (let i = 0; i < 10; i++) {
          const r = await get<{ status: string; me: MeDto }>(`/payments/${inv.paymentId}`).catch(() => null);
          if (r?.status === 'PAID') {
            setMe(r.me);
            break;
          }
          await new Promise((res) => setTimeout(res, 1200));
        }
        qc.invalidateQueries({ queryKey: ['me'] });
        onClose();
      } else if (status === 'failed') toast('Платёж не прошёл', 'error');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <GlassSheet open={open} onClose={onClose} title="Премиум-крутки за Telegram Stars">
      <div className="mb-3 flex justify-center"><StarIcon size={72} /></div>
      {multiplier > 1 && (
        <div className="mb-3 flex items-center gap-3 rounded-[14px] px-3.5 py-3" style={{ background: 'linear-gradient(120deg, rgba(255,201,60,0.18), rgba(51,144,236,0.14))' }}>
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[rgba(255,201,60,0.22)] text-[17px] font-extrabold text-[var(--star-text)]">×{multiplier}</span>
          <span className="text-[14px] leading-snug"><b className="block text-[15px]">Премиум-крутки: шанс ×{multiplier}</b>Шанс на подарки в {multiplier} раз выше, чем у обычной бесплатной крутки. Крутите их отдельной золотой кнопкой.</span>
        </div>
      )}
      <ul className="section !bg-[#2c2c2e]">
        {packages.map((p, i) => {
          const total = p.spins + p.bonusSpins;
          const on = sel?.id === p.id;
          return (
            <li key={p.id}>
              <button type="button" aria-pressed={on} onClick={() => setPicked(p.id)} className={`cell w-full text-left ${on ? 'bg-[rgba(51,144,236,0.14)]' : ''}`} style={{ gridTemplateColumns: '54px 1fr auto' }}>
                <span className="relative h-7 w-[54px]" aria-hidden>
                  {Array.from({ length: Math.min(4, i + 1) }, (_, k) => (
                    <span key={k} className="absolute top-0.5" style={{ left: k * 9, zIndex: 10 - k }}><StarIcon size={24} /></span>
                  ))}
                </span>
                <span>
                  <span className="t flex flex-wrap items-center gap-1.5 font-semibold">
                    {total} {plural(total, 'премиум-крутка', 'премиум-крутки', 'премиум-круток')}
                    {p.badge && <span className="pill pill-blue">{p.badge}</span>}
                  </span>
                  <span className="s">{p.bonusSpins > 0 ? `${p.spins} + ${p.bonusSpins} бонусных` : 'без бонуса'}</span>
                </span>
                <span className="inline-flex items-center gap-1 font-semibold"><StarIcon size={15} />{p.priceStars}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {sel && (
        <GlassButton variant="gold" size="lg" className="mt-4 w-full" disabled={Boolean(busy)} onClick={() => buy(sel)}>
          {busy ? 'Открываем оплату…' : <>Купить премиум-крутки за <StarIcon size={17} /> {sel.priceStars}</>}
        </GlassButton>
      )}
      <p className="mt-3 text-center text-[13px] text-muted">Оплата только Telegram Stars внутри Telegram. Возвратов нет.</p>
    </GlassSheet>
  );
}

function WheelSkeleton() {
  return (
    <div aria-busy="true" aria-label="Загрузка">
      <Skeleton className="h-[52px] w-full rounded-full" />
      <Skeleton className="mt-4 h-[82px] w-full" />
      <Skeleton className="mx-auto mt-6 aspect-square w-full max-w-[340px] rounded-full" />
      <Skeleton className="mt-6 h-14 w-full" />
    </div>
  );
}
