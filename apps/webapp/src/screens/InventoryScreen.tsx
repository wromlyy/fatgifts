import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import type { InventoryItemDto, PrizeDto, WithdrawalDto } from '@fw/shared';
import { GlassButton, GlassModal, Skeleton } from '../ui/glass';
import { EmptyState, NftAttrs, PrizeImage, ScreenHeader, StarIcon } from '../ui/common';
import { patchMe, useInventory, useMe, useProfile, type InventoryData } from '../hooks';
import { get, post, randomKey } from '../lib/api';
import { haptic, openInvoice } from '../lib/tg';
import { plural, timeAgo } from '../lib/format';
import { errorText, guarded, useApp } from '../store';
import { ClaimNote } from './WheelScreen';

const STATUS_PILL: Record<string, string> = { PENDING: 'pill-gray', PROCESSING: 'pill-orange', SENT: 'pill-blue', RECEIVED: 'pill-green', REJECTED: 'pill-red', FAILED: 'pill-red' };

interface ShopOffer {
  id: string;
  name: string;
  imageUrl?: string;
  emoji?: string | null;
  type?: string;
  mode?: 'MANUAL' | 'GIFT' | 'AUTO';
  price: number;
}

interface GiftCatalog {
  enabled: boolean;
  gifts: { id: string; emoji: string | null; price: number }[];
  items?: (ShopOffer & { telegramGiftId?: string })[];
}

interface ShopCard {
  key: string;
  prize?: PrizeDto;
  offer?: ShopOffer;
}

function shopCards(prizes: PrizeDto[], shop?: GiftCatalog) {
  const cards = new Map<string, ShopCard>();
  for (const prize of prizes) {
    const key = prize.telegramGiftId ? `gift:${prize.telegramGiftId}` : `prize:${prize.id}`;
    if (!cards.has(key)) cards.set(key, { key, prize });
  }
  if (!shop?.enabled) return [...cards.values()];
  for (const item of shop.items ?? []) {
    const key = item.telegramGiftId ? `gift:${item.telegramGiftId}` : item.id;
    const card = cards.get(key);
    if (!card) cards.set(key, { key, offer: item });
    else if (!card.offer) card.offer = item;
    else cards.set(item.id, { key: item.id, offer: item });
  }
  for (const gift of shop.gifts) {
    const key = `gift:${gift.id}`;
    if (!cards.has(key)) cards.set(key, { key, offer: { ...gift, name: 'Подарок Telegram' } });
  }
  return [...cards.values()];
}

/** «Инвентарь»: подарки (вывод в Telegram / обмен), витрина за звёзды, история выводов. */
export function InventoryScreen() {
  const me = useMe().data;
  const inv = useInventory();
  const profile = useProfile();
  const shop = useQuery({ queryKey: ['gift-shop'], queryFn: () => get<GiftCatalog>('/gift-shop') });
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [tab, setTab] = useState<'gifts' | 'withdrawals'>('gifts');
  const [picked, setPicked] = useState<InventoryItemDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const coins = inv.data?.coins ?? me?.coins ?? 0;
  const withdrawals = profile.data?.withdrawals ?? [];
  const showWithdrawals = Boolean(me?.isAdmin && tab === 'withdrawals');
  const cards = shopCards(inv.data?.catalog ?? [], shop.data);

  const refresh = () => {
    for (const k of ['inventory', 'me', 'profile', 'gift-shop']) qc.invalidateQueries({ queryKey: [k] });
  };

  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    try {
      await fn();
    } catch (err) {
      haptic.error();
      toast(errorText(err), 'error');
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const exchangeCoins = (item: InventoryItemDto) =>
    run(item.id, async () => {
      setPicked(null);
      const prev = qc.getQueryData<InventoryData>(['inventory']);
      qc.setQueryData<InventoryData>(['inventory'], (d) => d && { ...d, coins: d.coins + item.prize.coinValue, items: d.items.filter((i) => i.id !== item.id) });
      const undo = patchMe((m) => ({ ...m, coins: m.coins + item.prize.coinValue }));
      try {
        await post(`/inventory/${item.id}/exchange-coins`);
        haptic.success();
        toast(`+${item.prize.coinValue} ${plural(item.prize.coinValue, 'звезда', 'звезды', 'звёзд')}`, 'success');
      } catch (err) {
        qc.setQueryData(['inventory'], prev);
        undo();
        throw err;
      }
    });

  const withdraw = (item: InventoryItemDto) =>
    run(item.id, async () => {
      setPicked(null);
      const w = await guarded(() => post<WithdrawalDto>(`/inventory/${item.id}/withdraw`, { key: randomKey() }));
      haptic.success();
      toast(w.userMessage ?? 'Заявка создана — подарок придёт в Telegram автоматически', 'success');
    });

  /** Покупка за Telegram Stars по реальной цене подарка. */
  const buy = (p: PrizeDto) =>
    run(p.id, async () => {
      const r = await post<{ link: string; stars: number }>('/inventory/purchase', { prizeId: p.id });
      const status = await openInvoice(r.link);
      if (status === 'paid') {
        haptic.success();
        toast(`«${p.name}» куплен — появится в инвентаре через пару секунд`, 'success');
        setTimeout(refresh, 2500);
      } else if (status === 'failed') toast('Платёж не прошёл', 'error');
    });

  /** Забрать за внутренние звёзды — только если баланса хватает целиком. */
  const takeForCoins = (p: PrizeDto) =>
    run(p.id, async () => {
      await post('/inventory/buy', { prizeId: p.id, key: randomKey() });
      haptic.success();
      toast(`«${p.name}» добавлен в инвентарь`, 'success');
    });

  const buyOffer = (offer: ShopOffer) =>
    run(offer.id, async () => {
      const key = randomKey();
      const result = await guarded(() => post<{ status: string }>('/gift-shop/buy', { giftId: offer.id, key }));
      if (result.status === 'FAILED') {
        toast('Покупка не прошла. Звёзды возвращены.', 'error');
        return;
      }
      haptic.success();
      const message = result.status === 'MANUAL' ? 'Заявка принята. Администратор выдаст товар вручную.'
        : result.status === 'PENDING' ? 'Подарок отправляется'
        : offer.mode === 'AUTO' ? 'Сообщение отправлено в бот' : 'Подарок отправлен в Telegram';
      toast(message, 'success');
    });

  const received = (w: WithdrawalDto) =>
    run(w.id, async () => {
      await post(`/withdrawals/${w.id}/received`);
      haptic.success();
    });

  return (
    <>
      <ScreenHeader title="Инвентарь" />
      <div className="mb-3.5 grid grid-cols-[auto_1fr] items-center gap-3 rounded-[16px] px-4 py-3.5" style={{ background: 'linear-gradient(135deg, #3a2a05, #1c1c1e 60%)', border: '1px solid rgba(255,201,60,0.22)' }}>
        <StarIcon size={44} />
        <div>
          <div className="text-[14px] text-muted">Баланс звёзд</div>
          <div className="text-[26px] font-bold tabular">{coins.toLocaleString('ru-RU')}</div>
        </div>
      </div>

      {me?.isAdmin && <div className="seg-ctl mb-3.5" role="group" aria-label="Раздел инвентаря">
        <button type="button" aria-pressed={tab === 'gifts'} onClick={() => setTab('gifts')}>Подарки{inv.data ? ` · ${inv.data.items.length}` : ''}</button>
        <button type="button" aria-pressed={tab === 'withdrawals'} onClick={() => setTab('withdrawals')}>Выводы{withdrawals.length ? ` · ${withdrawals.length}` : ''}</button>
      </div>}

      {!showWithdrawals ? (
        <>
          {inv.isLoading && <Skeleton className="h-40 w-full" />}
          {inv.data && inv.data.items.length === 0 && <div className="section"><EmptyState title="Подарков пока нет" text="Крутите колесо и участвуйте в розыгрышах — выигрыши появятся здесь" /></div>}
          <div className="gifts">
            {inv.data?.items.map((item) => (
              <button key={item.id} type="button" className="gcard" onClick={() => item.status === 'OWNED' && setPicked(item)} disabled={busy === item.id}>
                {item.status === 'WITHDRAWING' && <span className="ribbon">вывод</span>}
                {item.status === 'OWNED' && Date.now() - new Date(item.createdAt).getTime() < 86_400_000 && <span className="ribbon ribbon-green">новый</span>}
                <PrizeImage prize={item.prize} size={86} className="mx-auto !rounded-[10px]" />
                <span className="nm">{item.prize.name}</span>
                {item.status === 'WITHDRAWING' ? <span className="price !bg-[var(--btn-tint)] !text-[var(--link)]">в пути</span> : <span className="price"><StarIcon size={13} />{item.prize.coinValue}</span>}
              </button>
            ))}
          </div>
          {inv.data && inv.data.items.length > 0 && <p className="foot-note">Нажмите на подарок, чтобы отправить его себе в Telegram или обменять на звёзды.</p>}

          <div className="sec-hd"><h2>Магазин</h2></div>
          <div className="gifts">
            {cards.map(({ key, prize, offer }) => {
              const name = offer?.name ?? prize?.name;
              const price = offer?.price ?? prize?.coinValue ?? 0;
              return (
                <div key={key} className="gcard">
                  {offer?.imageUrl ? <img className="mx-auto h-16 w-16 object-contain" src={offer.imageUrl} alt="" />
                    : prize ? <PrizeImage prize={prize} size={64} className="mx-auto" />
                    : <span className="grid h-16 place-items-center text-[36px]" aria-hidden>{offer?.emoji ?? '🎁'}</span>}
                  <span className="nm">{name}</span>
                  {offer?.type && <span className="text-[12px] text-muted">{offer.type}</span>}
                  {prize && (
                    <GlassButton size="sm" variant="gold" className="mt-2 w-full !min-h-[44px] !gap-1 !px-2 !text-[14px]" disabled={busy === prize.id} onClick={() => buy(prize)} aria-label={`Купить «${name}» за ${prize.priceStars} Telegram Stars`}>
                      Купить <StarIcon size={13} />{prize.priceStars}
                    </GlassButton>
                  )}
                  {!prize && offer ? (
                    <GlassButton size="sm" variant="gold" className="mt-2 w-full !min-h-[44px] !gap-1 !px-2 !text-[14px]" disabled={busy !== null || coins < price} onClick={() => buyOffer(offer)} aria-label={`Купить «${name}» за ${price} звёзд с баланса`}>
                      Купить <StarIcon size={13} />{price}
                    </GlassButton>
                  ) : prize && price > 0 && coins >= price ? (
                    <button type="button" className="mt-1 min-h-[44px] w-full text-[12px] leading-tight text-[var(--link)]" disabled={busy !== null} onClick={() => offer ? buyOffer(offer) : takeForCoins(prize)}>
                      или за {price} {plural(price, 'звезду', 'звезды', 'звёзд')} с баланса
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="section">
          {withdrawals.length === 0 && <EmptyState title="Выводов ещё не было" text="Отправьте подарок себе — статус появится здесь" />}
          {withdrawals.map((w) => (
            <div key={w.id} className="cell">
              <PrizeImage prize={w.prize} size={40} />
              <span className="min-w-0">
                <span className="t">{w.prize.name}</span>
                <span className="s">{w.userMessage ?? timeAgo(w.createdAt)}</span>
                {w.status === 'SENT' && <button type="button" className="mt-1 min-h-[36px] text-[14px] text-[var(--link)]" onClick={() => received(w)}>Подарок получен</button>}
              </span>
              <span className={`pill ${STATUS_PILL[w.status] ?? 'pill-gray'}`}>{w.statusLabel}</span>
            </div>
          ))}
        </div>
      )}

      <GlassModal open={Boolean(picked)} onClose={() => setPicked(null)} title={picked?.prize.name ?? 'Подарок'}>
        {picked && (
          <div className="text-center">
            <PrizeImage prize={picked.prize} size={120} glow className="mx-auto" />
              {picked.prize.nft && <NftAttrs nft={picked.prize.nft} className="mt-3" />}
            <p className="mt-3 text-[14px] text-muted">Подарок будет отправлен вам в Telegram автоматически. Проверьте, что в настройках приватности разрешены подарки.</p>
            {me?.ui.contactUsername && picked.prize.withdrawable && <ClaimNote me={me} textKey="withdraw.claim" />}
            <div className="mt-4 grid gap-2">
              {picked.prize.withdrawable && <GlassButton variant="gold" onClick={() => withdraw(picked)}><PaperPlaneTilt size={18} weight="fill" />Отправить себе в Telegram</GlassButton>}
              {picked.prize.coinValue > 0 && <GlassButton variant="tint" onClick={() => exchangeCoins(picked)}><StarIcon size={16} />Обменять на {picked.prize.coinValue} {plural(picked.prize.coinValue, 'звезду', 'звезды', 'звёзд')}</GlassButton>}
            </div>
          </div>
        )}
      </GlassModal>
    </>
  );
}
