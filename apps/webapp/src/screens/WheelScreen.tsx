import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Flame, Info, Plus } from '@phosphor-icons/react';
import type { FeedItemDto, MeDto, PrizeDto, SpinResultDto } from '@fw/shared';
import { GlassButton, GlassModal, GlassSheet, Skeleton } from '../ui/glass';
import { GoldBurst } from '../ui/motion';
import { Avatar, NftAttrs, PrizeImage, SpinIcon, StarIcon, backdropVars } from '../ui/common';
import { CapsCard } from './CapsCard';
import { LoseSheet } from './LoseSheet';
import { Wheel, type WheelHandle } from '../wheel/Wheel';
import { serverNow, setMe, useFeed, useMe, useNow, useWheel } from '../hooks';
import { demoMode, post, randomKey, ApiError } from '../lib/api';
import { haptic, openTgLink } from '../lib/tg';
import { applyTone } from '../lib/season';
import { SeasonHat } from '../ui/Season';
import { Sticker } from '../ui/Sticker';
import { ShareButton } from '../ui/ShareButton';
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
  const setTopup = useApp((s) => s.setTopup);
  const season = useApp((s) => s.season);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [, setFreeTick] = useState(0);
  // Режим «два колеса»: какое колесо открыто (у каждого свои призы и своя кнопка).
  const [view, setView] = useState<'regular' | 'premium'>('regular');
  const dual = Boolean(wheel.data?.premiumSectors?.length);
  const shown = dual && view === 'premium' ? wheel.data!.premiumSectors! : wheel.data?.sectors ?? [];

  // Премиум-колесо перекрашивает весь экран (data-premium в styles.css).
  const premiumTone = dual && view === 'premium';
  useEffect(() => {
    applyTone({ premium: premiumTone });
    return () => applyTone({ premium: false });
  }, [premiumTone]);

  // Призы колеса — уникальные подарки с секторов (без «Мимо»), от дорогих к дешёвым.
  const prizes = useMemo(() => {
    const map = new Map<string, PrizeDto>();
    for (const s of shown) if (s.prize.type !== 'EMPTY') map.set(s.prize.id, s.prize);
    return [...map.values()].sort((a, b) => b.coinValue - a.coinValue);
  }, [shown]);

  if (!me || !wheel.data) return <WheelSkeleton />;

  const freeAt = me.nextFreeSpinAt ? new Date(me.nextFreeSpinAt).getTime() : 0;
  const freeReady = me.freeSpinAvailable || (freeAt > 0 && freeAt <= serverNow());
  // Обычные крутки: бесплатная раз в 24 часа + бонусные (задания, друзья). Премиум — купленные за Stars.
  const regularLeft = Math.max(0, me.spinsBalance - me.paidSpins);
  const canRegular = freeReady || regularLeft > 0;
  // Премиум-крутка: купленная за Stars или за звёзды с баланса (цена — в админке).
  const coinPrice = me.ui.premiumSpinCoins;
  const canPremium = me.paidSpins > 0 || (coinPrice > 0 && me.coins >= coinPrice);
  const canSpin = canRegular || canPremium;

  const spin = async (mode: 'regular' | 'premium' = canRegular ? 'regular' : 'premium') => {
    if (spinning) return;
    if ((mode === 'premium' && !canPremium) || (mode === 'regular' && !canRegular && !canPremium)) {
      setTopup('spins');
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
      if (err instanceof ApiError && (err.code === 'NO_SPINS' || err.code === 'NO_PREMIUM')) setTopup('spins');
      else toast(errorText(err), 'error');
      qc.invalidateQueries({ queryKey: ['me'] });
    } finally {
      setSpinning(false);
    }
  };

  const freeLeft = regularLeft + (freeReady ? 1 : 0);
  const name = me.firstName || me.username || 'Игрок';
  return (
    <>
      <h1 className="sr-only">Колесо подарков</h1>
      <div className="mb-3 flex items-center gap-2.5">
        <button type="button" onClick={() => setTab('profile')} aria-label="Профиль" className="relative shrink-0 rounded-full" style={{ boxShadow: '0 0 0 3px #fff' }}>
          <Avatar name={name} photo={me.photoUrl} id={me.telegramId} size={46} />
          <SeasonHat id={season} className="avatar-hat" />
        </button>
        <div className="bal-pill min-w-0 flex-1">
          <StarIcon size={25} />
          <span className="tabular" aria-label={`${me.coins} ${plural(me.coins, 'звезда', 'звезды', 'звёзд')}`}>{me.coins.toLocaleString('ru-RU')}</span>
          <span className="ml-auto inline-flex items-center gap-1" title="Обычные крутки"><SpinIcon size={20} /><span className="tabular">{freeLeft}</span><span className="sr-only">обычных круток</span></span>
          {me.paidSpins > 0 && <span className="ml-1.5 inline-flex items-center gap-1 text-[var(--star-text)]" title="Премиум-крутки"><SpinIcon size={20} gold /><span className="tabular">{me.paidSpins}</span><span className="sr-only">премиум-круток</span></span>}
          <button type="button" onClick={() => setTopup('balance')} aria-label="Пополнить баланс или купить крутки" className="btn btn-primary btn-round ml-1 h-9 w-9 shrink-0">
            <Plus size={17} weight="bold" />
          </button>
        </div>
      </div>

      <LiveStrip streak={me.streakDays} />

      {dual && (
        <div className="seg-ctl mt-3" role="tablist" aria-label="Колесо">
          <button type="button" role="tab" aria-pressed={view === 'regular'} aria-selected={view === 'regular'} disabled={spinning} onClick={() => setView('regular')}>
            {wheel.data.wheels.regularTitle}
          </button>
          <button type="button" role="tab" aria-pressed={view === 'premium'} aria-selected={view === 'premium'} disabled={spinning} onClick={() => setView('premium')}>
            <StarIcon size={17} />{wheel.data.wheels.premiumTitle}
          </button>
        </div>
      )}

      <div className="-mx-1.5 mt-7">
        <Wheel key={dual ? view : 'one'} ref={wheelRef} sectors={shown} premium={dual && view === 'premium'} onHub={() => void spin(dual ? view : undefined)} hubDisabled={spinning} hubLabel={spinning ? '…' : 'Крутить'} />
      </div>

      <div className="mt-6 grid gap-2.5">
        {(!dual || view === 'regular') && (
        <GlassButton variant="gold" size="lg" className="w-full" disabled={spinning || !canRegular} onClick={() => void spin('regular')}>
          {spinning ? 'Крутится…' : freeReady ? 'Крутить бесплатно' : regularLeft > 0 ? `Крутить, есть ещё ${regularLeft}` : <>Бесплатно через <FreeSpinTimer until={freeAt} onReady={() => setFreeTick((n) => n + 1)} /></>}
        </GlassButton>
        )}
        {(!dual || view === 'premium') && (
        <GlassButton variant={dual ? 'gold' : 'tint'} size="lg" className="w-full" disabled={spinning} onClick={() => void spin('premium')}>
          {spinning && dual ? (
            'Крутится…'
          ) : me.paidSpins > 0 ? (
            `Премиум-крутка, есть ${me.paidSpins}`
          ) : canPremium ? (
            <>Премиум за <StarIcon size={21} />{coinPrice}</>
          ) : (
            'Купить премиум-крутки'
          )}
        </GlassButton>
        )}
        <p className="text-center text-[13px] text-muted">
          {dual
            ? view === 'regular'
              ? 'Обычное колесо — бесплатная крутка раз в 24 часа.'
              : `Премиум-колесо — дорогие подарки. Крутка — за Telegram Stars${coinPrice > 0 ? ` или ${coinPrice} звёзд с баланса` : ''}, шанс на подарки ×${me.paidMultiplier}.`
            : `Обычная — бесплатно раз в 24 часа. Премиум — за Telegram Stars${coinPrice > 0 ? ` или ${coinPrice} звёзд с баланса` : ''}, шанс на подарки ×${me.paidMultiplier}.`}
        </p>
      </div>

      <div className="section mt-4 flex items-center gap-3 px-[18px] py-3.5">
        <span className="min-w-0 flex-1">
          <small className="block text-[13px] text-muted">Следующая бесплатная крутка</small>
          <b className="fatter tabular block text-[28px]" aria-live="polite">{freeReady ? 'Уже ждёт' : <FreeSpinTimer until={freeAt} onReady={() => setFreeTick((n) => n + 1)} />}</b>
        </span>
        {!freeReady && freeAt > 0 && <FreeRing until={freeAt} />}
      </div>

      {me.collectibles.length ? me.collectibles.map((c) => <CapsCard key={c.id} me={me} c={c} />) : null}

      <div className="sec-hd">
        <h2>Призы колеса</h2>
        <button type="button" className="flex min-h-[44px] items-center gap-1 text-[15px] font-semibold text-muted" onClick={() => setRulesOpen(true)}>
          <Info size={18} weight="fill" aria-hidden /> Правила
        </button>
      </div>
      <div className="gifts">
        {prizes.map((p) => (
          <div key={p.id} className="gcard" style={backdropVars(p.slug)}>
            <PrizeImage prize={p} size={86} />
            <span className="nm">{p.name}</span>
            {p.type === 'CAPS' ? (
              <span className="price">{me.caps.target} = {me.caps.reward?.name ?? 'подарок'}</span>
            ) : (
              p.priceStars > 0 && <span className="price"><StarIcon size={16} />{p.priceStars}</span>
            )}
          </div>
        ))}
      </div>

      <ResultModal result={result && result.prize.type !== 'EMPTY' ? result : null} onClose={() => setResult(null)} onAgain={() => { setResult(null); void spin(); }} me={me} />
      <LoseSheet open={result?.prize.type === 'EMPTY'} onClose={() => setResult(null)} onAgain={() => { setResult(null); void spin(); }} me={me} />
      {/* canSpin: есть хоть какая-то крутка (для подсказок ниже) */}
      {!canSpin && <span className="sr-only">Круток нет — купите премиум-крутки или дождитесь бесплатной</span>}
      <GlassSheet open={rulesOpen} onClose={() => setRulesOpen(false)} title="Правила">
        <p className="whitespace-pre-line pb-2 text-[15px] leading-relaxed text-muted">{wheel.data.rules}</p>
      </GlassSheet>
    </>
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
      <h2 className="sr-only">Сейчас выигрывают</h2>
      <div className="flex min-h-[42px] items-center gap-[7px]">
        {streak > 0 && (
          <span className="win-chip !mr-0 gap-1 !px-3" title="Серия дней">
            <Flame size={19} weight="fill" className="text-[#ffb13d]" aria-hidden />
            <span className="fat text-[16px]">{streak}</span>
            <span className="sr-only">{plural(streak, 'день', 'дня', 'дней')} подряд</span>
          </span>
        )}
        {items.length === 0 ? (
          <p className="win-chip !mr-0 text-muted">Здесь появятся выигрыши игроков</p>
        ) : (
          <div className="strip" aria-label="Последние выигрыши">
            <div className="strip-track">
              {[...items, ...items].map((f, i) => (
                <div key={`${f.id}-${i}`} className="win-chip" aria-hidden={i >= items.length || undefined}>
                  <Sticker src={f.prize.imageUrl} size={27} alt={f.prize.name} className="h-[27px] w-[27px]" loading="lazy" />
                  <span>{f.maskedName}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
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
    <svg viewBox="0 0 64 64" width={56} height={56} aria-hidden>
      <circle cx="32" cy="32" r="26" fill="none" strokeWidth="13" style={{ stroke: 'var(--card2)' }} />
      <circle cx="32" cy="32" r="26" fill="none" stroke="#ffd021" strokeWidth="13" strokeLinecap="round" strokeDasharray="163.4" strokeDashoffset={(163.4 * ratio).toFixed(1)} transform="rotate(-90 32 32)" />
    </svg>
  );
}

/** «Напишите @username, чтобы получить подарок» — с кнопкой, открывающей чат. Имя и текст — из админки. */
export function ClaimNote({ me, textKey }: { me: MeDto; textKey: 'win.claim' | 'withdraw.claim' }) {
  const u = me.ui.contactUsername;
  const fallback = textKey === 'win.claim' ? 'Чтобы получить подарок, напишите любое сообщение {username}.' : 'Для вывода напишите любое сообщение {username}.';
  const [before, after] = (me.ui.texts[textKey] ?? fallback).split('{username}');
  return (
    <div className="mt-3 w-full rounded-[18px] bg-[var(--section)] px-4 py-3 text-left text-[14px]">
      {before}
      <button type="button" className="font-semibold text-[var(--link)] underline" onClick={() => openTgLink(`https://t.me/${u.replace(/^@/, '')}`)}>{u}</button>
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
    <GlassModal open={Boolean(result)} onClose={onClose} title={empty ? 'В этот раз мимо' : 'Выигрыш'} hideTitle full>
      {result && (
        <div className="mx-auto flex min-h-[calc(100%-60px)] max-w-[480px] flex-col text-center" role="status" aria-live="assertive">
          {!empty && <GoldBurst play />}
          <div className="relative flex flex-1 flex-col items-center justify-center">
            {!empty && <PrizeImage prize={{ ...result.prize, imageUrl: caps && col ? col.iconUrl : result.prize.imageUrl }} size={250} glow className="mb-6" />}
            {result.prize.nft && <NftAttrs nft={result.prize.nft} className="mb-3 max-w-[300px]" />}
            {empty ? (
              <>
                <p className="text-[19px] font-semibold">В этот раз мимо</p>
                <p className="mt-1 text-[14px] text-muted">Серия дней и задания дают больше прокрутов. Следующий может быть удачнее.</p>
              </>
            ) : (
              <>
                {!caps && !result.coinsAwarded && <p className="text-[17px] font-semibold">Вы выиграли</p>}
                <p className="fatter text-[42px]">
                  {caps ? `${col?.name ?? 'Кепки'} +${result.capsAwarded}` : result.coinsAwarded ? `+${result.coinsAwarded} ${plural(result.coinsAwarded, 'звезда', 'звезды', 'звёзд')}` : result.prize.name}
                </p>
                <p className="mt-3 max-w-[34ch] text-[16px]">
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
          <div className="relative mt-6 grid gap-2.5">
            {canAgain && <GlassButton variant="gold" size="lg" onClick={onAgain}>Крутить ещё</GlassButton>}
            {result.inventoryItemId && <ShareButton itemId={result.inventoryItemId} name={result.prize.name} refLink={me.refLink} />}
            <GlassButton variant="ghost" onClick={onClose}>Готово</GlassButton>
          </div>
        </div>
      )}
    </GlassModal>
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
