import type { PrizeDto } from '@fw/shared';
import { Plus } from '@phosphor-icons/react';
import { CountUp } from './motion';
import { demoMode } from '../lib/api';
import { cx } from './glass';
import { useApp } from '../store';

/** Мягкий цветной фон под подарком (как у подарков Telegram). */
const TINT: Record<string, string> = {
  heart: '255,95,162', bear: '176,113,63', gift: '51,144,236', rose: '224,32,63', cake: '255,127,170', bouquet: '255,140,160',
  rocket: '90,200,250', champagne: '255,201,60', cup: '245,180,0', ring: '63,168,255', gem: '63,168,255', coins: '255,201,60', nft: '245,180,0', caps: '51,144,236',
};
export const tintOf = (slug?: string) => TINT[slug ?? ''] ?? '120,120,128';

/** Картинка подарка на цветной подложке. */
export function PrizeImage({ prize, size = 64, glow, className }: { prize: Pick<PrizeDto, 'imageUrl' | 'name' | 'type'> & { slug?: string }; size?: number; glow?: boolean; className?: string }) {
  const img = Math.round(size * (glow ? 0.86 : 0.78));
  return (
    <div className={cx('gift-bd shrink-0', className)} style={{ width: size, height: size, ['--tint' as string]: tintOf(prize.slug), borderRadius: size > 90 ? '50%' : 12 }}>
      <img
        src={prize.imageUrl}
        alt={prize.name}
        width={img}
        height={img}
        loading="lazy"
        className="gift-img"
        referrerPolicy="no-referrer"
        style={{ width: img, height: img, opacity: prize.type === 'EMPTY' ? 0.5 : 1 }}
        onError={(e) => {
          const el = e.currentTarget;
          if (prize.type === 'CAPS' && !el.src.endsWith('cap.svg')) {
            el.src = './prizes/cap.svg';
            return;
          }
          if (prize.type === 'NFT' && !el.src.endsWith('nft.svg')) {
            el.src = './prizes/nft.svg';
            return;
          }
          if (!el.src.endsWith('gift.svg') && !el.src.endsWith('empty.svg')) {
            el.src = prize.type === 'EMPTY' ? './prizes/empty.svg' : './prizes/gift.svg';
          }
        }}
      />
    </div>
  );
}

/** Значок Telegram Stars / внутренних звёзд. */
export function StarIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} aria-hidden style={{ flex: 'none' }}>
      <defs>
        <linearGradient id="tgstar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFE68A" />
          <stop offset=".5" stopColor="#FFC23C" />
          <stop offset="1" stopColor="#F08F00" />
        </linearGradient>
      </defs>
      <path d="M12 2.6l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z" fill="url(#tgstar)" stroke="url(#tgstar)" strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  );
}

/** Значок прокрута колеса (бонусные/купленные спины). */
export function SpinIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} aria-hidden style={{ flex: 'none' }}>
      <defs>
        <linearGradient id="tgspin" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7DD3FC" />
          <stop offset=".5" stopColor="#38BDF8" />
          <stop offset="1" stopColor="#0284C7" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r="8.2" fill="none" stroke="url(#tgspin)" strokeWidth="2.2" />
      <circle cx="12" cy="12" r="2.2" fill="url(#tgspin)" />
      <path d="M12 3.8v3.2M12 17v3.2M3.8 12h3.2M17 12h3.2M6.1 6.1l2.3 2.3M15.6 15.6l2.3 2.3M6.1 17.9l2.3-2.3M15.6 8.4l2.3-2.3" stroke="url(#tgspin)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** Награда задания/промо: иконки звёзд и/или прокрутов + текст. */
export function RewardIcons({ coins, spins, size = 13 }: { coins: number; spins: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-1">
      {coins > 0 && (
        <span className="inline-flex items-center gap-0.5">
          <StarIcon size={size} />
          <span>+{coins}</span>
        </span>
      )}
      {spins > 0 && (
        <span className="inline-flex items-center gap-0.5">
          <SpinIcon size={size} />
          <span>+{spins}</span>
        </span>
      )}
      {coins <= 0 && spins <= 0 && <span>—</span>}
    </span>
  );
}

export function CoinBalance({ coins }: { coins: number }) {
  const setTopup = useApp((s) => s.setTopup);
  return (
    <button type="button" className="flex min-h-[44px] items-center gap-1.5 rounded-full bg-[#1c1c1e] py-1 pl-2 pr-1" aria-label={`Баланс: ${coins} звёзд. Пополнить`} onClick={() => setTopup('balance')}>
      <StarIcon />
      <CountUp value={coins} className="text-[15px] font-bold" />
      <span className="ml-1 grid h-9 w-9 place-items-center rounded-full bg-[var(--btn)] text-white"><Plus size={16} weight="bold" aria-hidden /></span>
    </button>
  );
}

/** Заголовок экрана: крупный заголовок iOS + баланс. */
export function ScreenHeader({ title, coins }: { title: string; coins?: number }) {
  return (
    <header className="mb-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <h1 className="large-title">{title}</h1>
        {demoMode && <span className="pill pill-gray">Демо</span>}
      </div>
      {coins !== undefined && <CoinBalance coins={coins} />}
    </header>
  );
}

export function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="px-6 py-10 text-center">
      <p className="text-[16px] font-semibold">{title}</p>
      <p className="mt-1 text-sm text-muted">{text}</p>
    </div>
  );
}

export function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="section px-3 py-3 text-center">
      <div className="text-[22px] font-bold tabular">{typeof value === 'number' ? <CountUp value={value} /> : value}</div>
      <div className="mt-0.5 text-[12px] text-muted">{label}</div>
    </div>
  );
}

/** Аватар: фото Telegram или буква на градиенте (цвет зависит от id, как в Telegram). */
export function Avatar({ name, photo, id, size = 40 }: { name: string; photo?: string | null; id?: string; size?: number }) {
  const n = [...(id ?? name)].reduce((a, c) => a + c.charCodeAt(0), 0) % 7;
  return (
    <span className={`av av-${n}`} style={{ width: size, height: size, fontSize: size * 0.4 }} aria-hidden>
      {photo ? <img src={photo} alt="" width={size} height={size} style={{ width: size, height: size, objectFit: 'cover' }} /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Характеристики NFT (по ссылке t.me/nft): модель, фон, символ с редкостью. */
export function NftAttrs({ nft, className }: { nft: NonNullable<PrizeDto['nft']>; className?: string }) {
  const rows = ([['Модель', nft.model], ['Фон', nft.backdrop], ['Символ', nft.symbol]] as const).filter(([, a]) => a?.name);
  if (!rows.length) return null;
  return (
    <div className={cx('w-full text-left text-sm', className)}>
      {rows.map(([label, a]) => (
        <div key={label} className="flex justify-between gap-3 py-0.5">
          <span className="text-muted">{label}</span>
          <span>
            {a!.name}
            {a!.rarity != null && <span className="text-muted"> · {String(a!.rarity).replace('.', ',')}%</span>}
          </span>
        </div>
      ))}
      {nft.issued && (
        <div className="flex justify-between gap-3 py-0.5">
          <span className="text-muted">Выпущено</span>
          <span>{nft.issued}</span>
        </div>
      )}
    </div>
  );
}
