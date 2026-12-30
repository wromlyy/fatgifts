import type { InventoryItemDto, RoadGift } from '@fw/shared';
import { haptic } from '../lib/tg';
import { PrizeImage, StarIcon, backdropVars } from '../ui/common';
import { GlassSheet } from '../ui/glass';
import './upgrade.css';

const fmt = (n: number) => n.toLocaleString('ru-RU');
export const giftPrize = (g: RoadGift) => ({ name: g.name, imageUrl: g.imageUrl, slug: g.slug, type: 'REAL' });
/** Подарок из инвентаря как ставка: id — предмет, а не приз каталога. */
export const itemGift = ({ id, prize: p }: InventoryItemDto): RoadGift => ({ id, slug: p.slug, name: p.name, imageUrl: p.imageUrl, value: p.coinValue });

/** «Что ставите»: звёзды или подарок из инвентаря. Общая для «Апгрейда» и «Мин». */
export function StakeSheet({ open, onClose, min, max, coins, items, itemId, amount, onAmount, onItem }: { open: boolean; onClose(): void; min: number; max: number; coins: number; items: InventoryItemDto[]; itemId: string; amount: string; onAmount(v: string): void; onItem(id: string): void }) {
  const all = Math.min(max, coins);
  const sums = [...new Set([min, 25, 50, 100, all])].filter((n) => n >= min && n <= max && (n <= coins || n === min)).sort((a, b) => a - b);
  return (
    <GlassSheet title="Что ставите" open={open} onClose={onClose}>
      <div className="upg-stars">
        <label>
          <StarIcon size={24} />
          <input inputMode="numeric" aria-label="Ставка в звёздах" placeholder={`От ${min}`} value={amount} onChange={(e) => onAmount(e.target.value.replace(/\D/g, '').slice(0, 7))} />
        </label>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => { onItem(''); onClose(); }}>Готово</button>
      </div>
      <div className="upg-quick upg-sums">
        {sums.map((n) => (
          <button key={n} type="button" aria-pressed={!itemId && Number(amount) === n} onClick={() => onAmount(String(n))}>{n === all ? 'Макс' : fmt(n)}</button>
        ))}
      </div>
      <h3 className="upg-h">Или подарок из инвентаря</h3>
      {items.length ? (
        <div className="gifts">
          {items.map((i) => <GiftCard key={i.id} gift={itemGift(i)} active={itemId === i.id} onPick={() => { onItem(i.id); onClose(); }} />)}
        </div>
      ) : (
        <p className="text-muted">Подарков от {fmt(min)} до {fmt(max)} ★ пока нет</p>
      )}
    </GlassSheet>
  );
}

export function GiftCard({ gift, tag, active, disabled, onPick }: { gift: RoadGift; tag?: string; active?: boolean; disabled?: boolean; onPick(): void }) {
  return (
    <button type="button" className="gcard upg-pick" style={backdropVars(gift.slug)} aria-pressed={active} disabled={disabled} onClick={() => { haptic.tick(); onPick(); }}>
      <PrizeImage prize={giftPrize(gift)} size={72} />
      <span className="nm">{gift.name}</span>
      <span className="price"><StarIcon size={15} />{fmt(gift.value)}</span>
      {tag && <span className="upg-tag">{tag}</span>}
    </button>
  );
}
