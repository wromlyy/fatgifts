import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cryptoTopup, type CryptoProviderId, type MeDto, type TopupMethods } from '@fw/shared';
import { queryClient, setMe } from '../hooks';
import { get, post } from '../lib/api';
import { payStars } from '../lib/pay';
import { haptic, openTgLink } from '../lib/tg';
import { errorText, useApp } from '../store';
import { StarIcon } from '../ui/common';
import { GlassButton, GlassSheet } from '../ui/glass';

const PRESETS = [50, 100, 250, 500, 1000, 2500];
const STARS_MAX = 10_000;
const TITLES: Record<CryptoProviderId, string> = { cryptobot: 'CryptoBot', xrocket: 'xRocket', wallet: 'Wallet' };
type Method = 'stars' | CryptoProviderId;
const fmt = (n: number) => n.toLocaleString('ru-RU');

/** Пополнение баланса; открывается с любого экрана по нажатию на баланс. */
export function TopupSheet() {
  const open = useApp((s) => s.topup);
  const setTopup = useApp((s) => s.setTopup);
  return (
    <GlassSheet open={open} onClose={() => setTopup(false)} title="Пополнить баланс">
      <TopupForm onDone={() => setTopup(false)} />
    </GlassSheet>
  );
}

function TopupForm({ onDone }: { onDone(): void }) {
  const toast = useApp((s) => s.toast);
  const m = useQuery({ queryKey: ['topup-methods'], queryFn: () => get<TopupMethods>('/payments/methods'), staleTime: 0 }).data;
  const [method, setMethod] = useState<Method>('stars');
  const [gram, setGram] = useState(true);
  const [amount, setAmount] = useState('100');
  const [busy, setBusy] = useState(false);
  /** Выставленный счёт в криптокошельке: ждём, пока сервис подтвердит оплату. */
  const [waiting, setWaiting] = useState<{ paymentId: string; link: string }>();
  const done = useRef(onDone);
  done.current = onDone;

  const success = () => {
    haptic.success();
    toast('Оплата прошла, звёзды на балансе', 'success');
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
        success();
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
  const stars = Number(amount);
  const min = crypto ? crypto.minStars : 1;
  const max = crypto ? crypto.maxStars : STARS_MAX;
  const valid = stars >= min && stars <= max;
  const useGram = gram && method !== 'wallet';
  const quote = crypto ? cryptoTopup(crypto, stars, useGram) : { usd: '', coins: stars * (m?.coinsPerStar ?? 1) };

  const pay = async () => {
    setBusy(true);
    try {
      if (method === 'stars') {
        const status = await payStars('/payments/balance', { stars });
        if (status === 'paid') success();
        else if (status === 'failed') toast('Платёж не прошёл', 'error');
      } else {
        const invoice = await post<{ paymentId: string; link: string }>('/payments/crypto', { provider: method, asset: useGram ? 'GRAM' : 'USDT', stars });
        setWaiting(invoice);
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
        <p className="mt-3 text-[19px] font-semibold">Ждём оплату</p>
        <p className="mt-1 text-[15px] text-muted">Звёзды придут сами, даже если закрыть это окно. Счёт действует час.</p>
        <GlassButton variant="gold" size="lg" className="mt-5 w-full" onClick={() => openTgLink(waiting.link)}>Открыть счёт</GlassButton>
        <GlassButton variant="ghost" className="mt-1 w-full" onClick={() => setWaiting(undefined)}>Выбрать другой способ</GlassButton>
      </div>
    );
  }

  const chip = (on: boolean) => `min-h-[44px] rounded-[12px] px-2 text-[15px] font-semibold ${on ? 'bg-[#153766] text-[var(--link)]' : 'bg-[#2c2c2e]'}`;
  return (
    <>
      {m && m.providers.length > 0 && (
        <div className="mb-3 grid grid-cols-2 gap-2" role="group" aria-label="Способ оплаты">
          {(['stars', ...m.providers] as Method[]).map((id) => (
            <button key={id} type="button" aria-pressed={method === id} className={chip(method === id)} onClick={() => { haptic.tick(); setMethod(id); }}>
              {id === 'stars' ? 'Telegram Stars' : TITLES[id]}
            </button>
          ))}
        </div>
      )}
      {crypto && method !== 'wallet' && (
        <div className="seg-ctl mb-3" role="group" aria-label="Монета">
          <button type="button" aria-pressed={gram} onClick={() => setGram(true)}>Gram{crypto.gramBonusPercent > 0 && <span className="text-[#5fdc7e]"> +{crypto.gramBonusPercent}%</span>}</button>
          <button type="button" aria-pressed={!gram} onClick={() => setGram(false)}>USDT</button>
        </div>
      )}
      <label className="flex items-center gap-2 rounded-[14px] bg-[#2c2c2e] px-4">
        <StarIcon size={24} />
        <input className="min-h-[54px] w-full min-w-0 bg-transparent text-[22px] font-bold outline-none" inputMode="numeric" aria-label="Сколько звёзд" placeholder="Сколько звёзд" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').slice(0, 7))} />
      </label>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {PRESETS.map((n) => (
          <button key={n} type="button" aria-pressed={stars === n} onClick={() => setAmount(String(n))} className={chip(stars === n)}>{fmt(n)} ★</button>
        ))}
      </div>
      {valid && (
        <p className="mt-3 flex justify-between text-[15px] text-muted">
          <span>На баланс придёт</span>
          <b className="text-[var(--star-text)]">{fmt(quote.coins)} ★</b>
        </p>
      )}
      <GlassButton variant="gold" size="lg" className="mt-3 w-full" disabled={busy || !valid} onClick={pay}>
        {busy ? 'Открываем оплату…' : !valid ? `От ${fmt(min)} до ${fmt(max)} ★` : crypto ? `Оплатить ${quote.usd.replace('.', ',')} $ через ${TITLES[method as CryptoProviderId]}` : `Пополнить за ${fmt(stars)} Stars`}
      </GlassButton>
    </>
  );
}
