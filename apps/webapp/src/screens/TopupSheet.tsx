import { useState } from 'react';
import { ArrowSquareOut } from '@phosphor-icons/react';
import { queryClient } from '../hooks';
import { payStars } from '../lib/pay';
import { haptic, openTgLink } from '../lib/tg';
import { errorText, useApp } from '../store';
import { StarIcon } from '../ui/common';
import { GlassButton, GlassSheet } from '../ui/glass';

const PRESETS = [50, 100, 250, 500, 1000, 2500];
const MAX = 10_000;

/** Пополнение баланса за Telegram Stars; открывается с любого экрана по нажатию на баланс. */
export function TopupSheet() {
  const open = useApp((s) => s.topup);
  const setTopup = useApp((s) => s.setTopup);
  const toast = useApp((s) => s.toast);
  const [amount, setAmount] = useState('100');
  const [busy, setBusy] = useState(false);
  const stars = Number(amount);
  const valid = stars >= 1 && stars <= MAX;

  const buy = async () => {
    setBusy(true);
    try {
      const status = await payStars('/payments/balance', { stars });
      if (status === 'paid') {
        haptic.success();
        toast('Оплата прошла, звёзды на балансе', 'success');
        for (const k of ['me', 'inventory', 'road', 'arena']) void queryClient.invalidateQueries({ queryKey: [k] });
        setTopup(false);
      } else if (status === 'failed') toast('Платёж не прошёл', 'error');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassSheet open={open} onClose={() => setTopup(false)} title="Пополнить баланс">
      <label className="flex items-center gap-2 rounded-[14px] bg-[#2c2c2e] px-4">
        <StarIcon size={24} />
        <input className="min-h-[54px] w-full min-w-0 bg-transparent text-[22px] font-bold outline-none" inputMode="numeric" aria-label="Сколько звёзд" placeholder="Сколько звёзд" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').slice(0, 5))} />
      </label>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {PRESETS.map((n) => (
          <button key={n} type="button" aria-pressed={stars === n} onClick={() => setAmount(String(n))} className={`min-h-[44px] rounded-[12px] text-[15px] font-semibold ${stars === n ? 'bg-[#153766] text-[var(--link)]' : 'bg-[#2c2c2e]'}`}>
            {n.toLocaleString('ru-RU')} ★
          </button>
        ))}
      </div>
      <GlassButton variant="gold" size="lg" className="mt-4 w-full" disabled={busy || !valid} onClick={buy}>
        {busy ? 'Открываем оплату…' : valid ? `Пополнить за ${stars.toLocaleString('ru-RU')} Stars` : `От 1 до ${MAX.toLocaleString('ru-RU')} Stars`}
      </GlassButton>
      <button type="button" className="mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 text-[15px] text-[var(--link)]" onClick={() => openTgLink('https://fragment.com/stars/buy')}>
        Нет Stars? Купить за Gram на Fragment <ArrowSquareOut size={18} aria-hidden />
      </button>
    </GlassSheet>
  );
}
