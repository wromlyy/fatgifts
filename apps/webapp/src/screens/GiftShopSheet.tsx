import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GlassButton, GlassSheet, Skeleton } from '../ui/glass';
import { get, post, randomKey } from '../lib/api';
import { queryClient } from '../hooks';
import { errorText } from '../store';

interface ShopGift { id: string; emoji: string | null; price: number; remaining: number | null }
interface ShopItem { id: string; name: string; imageUrl: string; price: number }
interface ShopData { enabled: boolean; balance: number; gifts: ShopGift[]; items?: ShopItem[]; history: { id: string; giftId: string; priceStars: number; status: string; createdAt: string }[] }

/** Магазин подарков Telegram: покупка за звёзды с баланса. Подарок приходит в профиль Telegram. */
export function GiftShopSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const q = useQuery({ enabled: open, queryKey: ['gift-shop'], queryFn: () => get<ShopData>('/gift-shop') });
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const d = q.data;

  const buy = async (g: { id: string; price: number }, okText: string) => {
    setBusy(g.id);
    setMsg(null);
    try {
      // Свой ключ на каждое нажатие: повторный запрос с тем же ключом сервер не спишет второй раз.
      await post('/gift-shop/buy', { giftId: g.id, key: randomKey() });
      setMsg({ ok: true, text: okText });
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(null);
      void queryClient.invalidateQueries({ queryKey: ['gift-shop'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    }
  };

  return (
    <GlassSheet open={open} onClose={onClose} title="Магазин подарков">
      {!d ? (
        <Skeleton className="h-40 w-full" />
      ) : !d.enabled ? (
        <p className="pb-2 text-[15px] text-muted">Магазин сейчас закрыт. Загляните позже.</p>
      ) : (
        <div className="grid gap-3 pb-2">
          <p className="text-[15px] text-muted">На балансе: <b className="text-[var(--text)]">{d.balance} ⭐</b>. Подарок придёт в ваш профиль Telegram.</p>
          <div aria-live="polite">{msg && <p className={`section px-4 py-3 ${msg.ok ? 'text-[#5fdc7e]' : 'text-danger'}`}>{msg.text}</p>}</div>
          {d.gifts.length === 0 && !(d.items ?? []).length && <p className="text-[15px] text-muted">Сейчас нет подарков в продаже.</p>}
          {(d.items ?? []).length > 0 && (
            <div className="section">
              {(d.items ?? []).map((i) => (
                <div key={i.id} className="cell">
                  <img src={i.imageUrl} alt="" width={44} height={44} style={{ objectFit: 'contain', borderRadius: 10, flex: 'none' }} />
                  <span className="t">{i.name}<small className="block text-[13px] text-muted">{i.price} ⭐</small></span>
                  <GlassButton disabled={Boolean(busy) || d.balance < i.price} onClick={() => void buy(i, `«${i.name}» куплен. Сообщение с подробностями пришло в бота.`)} aria-label={`Купить ${i.name} за ${i.price} звёзд`}>
                    {busy === i.id ? 'Покупаем…' : d.balance < i.price ? 'Мало звёзд' : 'Купить'}
                  </GlassButton>
                </div>
              ))}
            </div>
          )}
          <div className="section">
            {d.gifts.map((g) => (
              <div key={g.id} className="cell">
                <span className="text-[28px]" aria-hidden>{g.emoji ?? '🎁'}</span>
                <span className="t">{g.price} ⭐{g.remaining != null && <small className="block text-[13px] text-muted">осталось {g.remaining}</small>}</span>
                <GlassButton disabled={Boolean(busy) || d.balance < g.price} onClick={() => void buy(g, `Подарок ${g.emoji ?? '🎁'} отправлен. Загляните в профиль Telegram.`)} aria-label={`Купить подарок за ${g.price} звёзд`}>
                  {busy === g.id ? 'Отправляем…' : d.balance < g.price ? 'Мало звёзд' : 'Купить'}
                </GlassButton>
              </div>
            ))}
          </div>
        </div>
      )}
    </GlassSheet>
  );
}
