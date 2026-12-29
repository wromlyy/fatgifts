import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cryptoTopup, type CryptoProviderId, type MeDto, type TopupMethods } from '@fw/shared';
import { queryClient, setMe, useMe, useWheel } from '../hooks';
import { get, post } from '../lib/api';
import { plural } from '../lib/format';
import { payStars } from '../lib/pay';
import { haptic, openTgLink } from '../lib/tg';
import { errorText, useApp } from '../store';
import { StarIcon } from '../ui/common';
import { GlassButton, GlassSheet } from '../ui/glass';

const PRESETS = [50, 100, 250, 500, 1000, 2500];
const STARS_MAX = 10_000;
const TITLES: Record<CryptoProviderId, string> = { xrocket: 'xRocket', wallet: 'Wallet' };
type Method = 'stars' | CryptoProviderId;
const fmt = (n: number) => n.toLocaleString('ru-RU');

/** Баланс и премиум-крутки: одно окно оплаты для всех экранов. */
export function TopupSheet() {
  const tab = useApp((s) => s.topup);
  const setTopup = useApp((s) => s.setTopup);
  return (
    <GlassSheet open={Boolean(tab)} onClose={() => setTopup(null)} title={tab === 'spins' ? 'Премиум-крутки' : 'Пополнить баланс'}>
      <TopupForm onDone={() => setTopup(null)} />
    </GlassSheet>
  );
}

function TopupForm({ onDone }: { onDone(): void }) {
  const toast = useApp((s) => s.toast);
  const setTopup = useApp((s) => s.setTopup);
  const spins = useApp((s) => s.topup) === 'spins';
  const packages = useWheel().data?.packages ?? [];
  const multiplier = useMe().data?.paidMultiplier ?? 1;
  const [picked, setPicked] = useState<string>();
  const m = useQuery({ queryKey: ['topup-methods'], queryFn: () => get<TopupMethods>('/payments/methods'), staleTime: 0 }).data;
  const [method, setMethod] = useState<Method>('stars');
  const [gram, setGram] = useState(true);
  const [amount, setAmount] = useState('100');
  const [busy, setBusy] = useState(false);
  /** Выставленный счёт в криптокошельке: ждём, пока сервис подтвердит оплату. */
  const [waiting, setWaiting] = useState<{ paymentId: string; link: string; spins: boolean }>();
  const done = useRef(onDone);
  done.current = onDone;

  const success = (forSpins: boolean) => {
    haptic.success();
    toast(forSpins ? 'Оплата прошла, крутки зачислены' : 'Оплата прошла, звёзды на балансе', 'success');
    for (const k of ['me', 'inventory', 'road', 'arena']) void queryClient.invalidateQueries({ queryKey: [k] });
    done.current();
  };

  useEffect(() => {
    if (!waiting) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const r = await get<{ status: string; me: MeDto }>(`/payments/${waiting.paymentId}`).catch(() => null);
      if (stop) return;
      if (r?.status === 'PAID') {
        setMe(r.me);
        success(waiting.spins);
      } else if (r?.status === 'FAILED') {
        setWaiting(undefined);
        toast('Счёт истёк, создайте новый', 'error');
      } else timer = setTimeout(check, 3500);
    };
    timer = setTimeout(check, 3500);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  const crypto = method !== 'stars' && m ? m : null;
  const min = crypto ? crypto.minStars : 1;
  const max = crypto ? crypto.maxStars : STARS_MAX;
  // Дешёвые пакеты меньше минимального счёта в крипте недоступны.
  const fits = (n: number) => !crypto || (n >= min && n <= max);
  const pack = packages.find((p) => p.id === picked && fits(p.priceStars)) ?? packages.find((p) => fits(p.priceStars));
  const stars = spins ? pack?.priceStars ?? 0 : Number(amount);
  const valid = spins ? Boolean(pack) : stars >= min && stars <= max;
  const useGram = gram && method !== 'wallet';
  const quote = crypto ? cryptoTopup(crypto, stars, useGram) : { usd: '', coins: stars * (m?.coinsPerStar ?? 1) };

  const pay = async () => {
    setBusy(true);
    try {
      if (method === 'stars') {
        const status = spins ? await payStars('/payments/invoice', { packageId: pack!.id }) : await payStars('/payments/balance', { stars });
        if (status === 'paid') success(spins);
        else if (status === 'failed') toast('Платёж не прошёл', 'error');
      } else {
        const invoice = await post<{ paymentId: string; link: string }>('/payments/crypto', { provider: method, asset: useGram ? 'GRAM' : 'USDT', ...(spins ? { packageId: pack!.id } : { stars }) });
        setWaiting({ ...invoice, spins });
        openTgLink(invoice.link);
      }
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (waiting) {
    return (
      <div className="pb-1 text-center" role="status">
        <StarIcon size={64} className="float mx-auto" />
        <p className="fatter mt-4 text-[26px]">Ждём оплату</p>
        <p className="mt-1 text-[15px] text-muted">{waiting.spins ? 'Крутки' : 'Звёзды'} придут сами, даже если закрыть это окно. Счёт действует час.</p>
        <GlassButton variant="gold" size="lg" className="mt-5 w-full" onClick={() => openTgLink(waiting.link)}>Открыть счёт</GlassButton>
        <GlassButton variant="ghost" className="mt-1 w-full" onClick={() => setWaiting(undefined)}>Выбрать другой способ</GlassButton>
      </div>
    );
  }

  const chip = (on: boolean) => `min-h-[48px] rounded-[17px] px-2 text-[15px] font-bold ${on ? 'bg-[#1f58e6] text-white shadow-[inset_0_-4px_0_#123fb3]' : 'bg-[var(--section)]'}`;
  const tile = (on: boolean) => `fat flex flex-col items-center gap-1.5 rounded-[24px] pb-3.5 pt-3 text-[20px] ${on ? 'bg-[#ffd021] text-[#3b2300] shadow-[inset_0_-5px_0_#e79b00]' : 'bg-[var(--section)] shadow-[inset_0_-5px_0_#d2dbed]'}`;
  return (
    <>
      <div className="seg-ctl mb-3" role="tablist" aria-label="Что купить">
        <button type="button" role="tab" aria-pressed={!spins} aria-selected={!spins} disabled={busy} onClick={() => setTopup('balance')}>Баланс</button>
        <button type="button" role="tab" aria-pressed={spins} aria-selected={spins} disabled={busy} onClick={() => setTopup('spins')}>Премиум-крутки</button>
      </div>
      {m && m.providers.length > 0 && (
        <div className="mb-3 grid gap-2" style={{ gridTemplateColumns: `1.5fr repeat(${m.providers.length}, 1fr)` }} role="group" aria-label="Способ оплаты">
          {(['stars', ...m.providers] as Method[]).map((id) => (
            <button key={id} type="button" aria-pressed={method === id} className={chip(method === id)} onClick={() => { haptic.tick(); setMethod(id); }}>
              {id === 'stars' ? 'Telegram Stars' : TITLES[id]}
            </button>
          ))}
        </div>
      )}
      {crypto && method !== 'wallet' && (
        <div className="seg-ctl mb-3" role="group" aria-label="Монета">
          <button type="button" aria-pressed={gram} onClick={() => setGram(true)}>Gram{!spins && crypto.gramBonusPercent > 0 && <span className="text-success"> +{crypto.gramBonusPercent}%</span>}</button>
          <button type="button" aria-pressed={!gram} onClick={() => setGram(false)}>USDT</button>
        </div>
      )}
      {spins ? (
        <>
          <ul className="grid gap-2">
            {packages.map((p) => {
              const total = p.spins + p.bonusSpins;
              const on = pack?.id === p.id;
              return (
                <li key={p.id}>
                  <button type="button" aria-pressed={on} disabled={!fits(p.priceStars)} onClick={() => { haptic.tick(); setPicked(p.id); }} className={`cell w-full rounded-[20px] text-left disabled:opacity-40 ${on ? 'bg-[#ffd021] text-[#3b2300] shadow-[inset_0_-5px_0_#e79b00]' : 'bg-[var(--section)] shadow-[inset_0_-5px_0_#d2dbed]'}`} style={{ gridTemplateColumns: '1fr auto' }}>
                    <span className="t font-semibold">{total} {plural(total, 'премиум-крутка', 'премиум-крутки', 'премиум-круток')}{p.coins > 0 && ` + ${fmt(p.coins)} ★`}</span>
                    <span className="fat inline-flex items-center gap-1 text-[18px]">
                      {crypto ? `${cryptoTopup(crypto, p.priceStars, false).usd.replace('.', ',')} $` : <><StarIcon size={19} />{fmt(p.priceStars)}</>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[13px] text-muted">
            {multiplier > 1 && `Шанс на подарки ×${multiplier}. `}
            {crypto && packages.some((p) => !fits(p.priceStars)) && `За крипту — от ${fmt(min)} ★.`}
          </p>
        </>
      ) : (
      <>
      <div className="grid grid-cols-3 gap-2.5">
        {PRESETS.map((n) => (
          <button key={n} type="button" aria-pressed={stars === n} onClick={() => setAmount(String(n))} className={tile(stars === n)}><StarIcon size={32} />{fmt(n)}</button>
        ))}
      </div>
      <label className="mt-2.5 flex items-center gap-2 rounded-[22px] bg-[var(--section)] px-4">
        <StarIcon size={26} />
        <input className="fat min-h-[56px] w-full min-w-0 bg-transparent text-[22px] outline-none" inputMode="numeric" aria-label="Сколько звёзд" placeholder="Сколько звёзд" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').slice(0, 7))} />
        <span className="shrink-0 text-[14px] text-muted">своя сумма</span>
      </label>
      </>
      )}
      {valid && !spins && (
        <p className="mt-3 flex justify-between text-[15px] text-muted">
          <span>На баланс придёт</span>
          <b className="text-[var(--star-text)]">{fmt(quote.coins)} ★</b>
        </p>
      )}
      <GlassButton variant="gold" size="lg" className="mt-3 w-full" disabled={busy || !valid} onClick={pay}>
        {busy ? 'Открываем оплату…' : !valid ? spins ? 'Нет подходящих пакетов' : `От ${fmt(min)} до ${fmt(max)} ★` : crypto ? `Оплатить ${quote.usd.replace('.', ',')} $ через ${TITLES[method as CryptoProviderId]}` : `${spins ? 'Купить' : 'Пополнить'} за ${fmt(stars)} Stars`}
      </GlassButton>
    </>
  );
}
