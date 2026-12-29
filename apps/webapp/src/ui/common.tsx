import type { CSSProperties } from 'react';
import type { PrizeDto } from '@fw/shared';
import { Flame, Gift, Plus } from '@phosphor-icons/react';
import { CountUp } from './motion';
import { demoMode } from '../lib/api';
import { cx } from './glass';
import { Sticker } from './Sticker';
import { useApp } from '../store';

/** Фон подарка, как у коллекционных подарков Telegram: светлый центр и тёмный край. */
const BACKDROP: Record<string, [string, string]> = {
  bear: ['#e0a363', '#8f521f'], rose: ['#ff7b86', '#b3122f'], rocket: ['#6bb7ff', '#1a55c8'], ring: ['#7fe3ea', '#0f7f97'], heart: ['#ff94cf', '#c02283'],
  gift: ['#ffc55c', '#c96206'], cake: ['#ffb0b8', '#c9405c'], bouquet: ['#c98cff', '#6a2bc4'], champagne: ['#9adf72', '#2f8a3a'], cup: ['#ffd75e', '#a86800'],
  gem: ['#7ccfff', '#1868cf'], angel: ['#ffe19a', '#b87a14'], nft_flamingo: ['#ffa3c4', '#d63d7f'], caps: ['#8fa6ff', '#3a45c9'], coins: ['#ffd75e', '#c97a00'], nft: ['#c98cff', '#6a2bc4'],
};
const OTHER: [string, string][] = [['#c98cff', '#6a2bc4'], ['#7ccfff', '#1868cf'], ['#ff94cf', '#c02283'], ['#9adf72', '#2f8a3a'], ['#7fe3ea', '#0f7f97'], ['#ffc55c', '#c96206']];
/** Свои подарки из админки получают цвет по slug — всегда один и тот же. */
export const backdropOf = (slug = ''): [string, string] => BACKDROP[slug] ?? OTHER[[...slug].reduce((a, c) => a + c.charCodeAt(0), 0) % OTHER.length];
export const backdropVars = (slug?: string) => {
  const [x, z] = backdropOf(slug);
  return { '--x': x, '--z': z } as CSSProperties;
};

/** Подарок-стикер на цветном фоне; крупный (от 90 px) — без фона. */
export function PrizeImage({ prize, size = 64, glow, className }: { prize: Pick<PrizeDto, 'imageUrl' | 'name' | 'type'> & { slug?: string }; size?: number; glow?: boolean; className?: string }) {
  const big = size > 90;
  const img = Math.round(size * (glow || big ? 0.86 : 0.76));
  return (
    <div className={cx('gift-bd shrink-0', big && 'gift-bd-big', className)} style={{ width: size, height: size, ...backdropVars(prize.slug) }}>
      <Sticker
        src={prize.imageUrl}
        size={img}
        kind={big ? 'big' : 'small'}
        alt={prize.name}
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
    <svg viewBox="0 0 24 24" width={size} height={size} className={cx('ico-star', className)} aria-hidden style={{ flex: 'none' }}>
      <defs>
        <linearGradient id="tgstar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFE45C" />
          <stop offset=".5" stopColor="#FFC23C" />
          <stop offset="1" stopColor="#FFB000" />
        </linearGradient>
      </defs>
      <path d="M12 2.6l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z" fill="url(#tgstar)" stroke="#D98200" strokeWidth={1.4} strokeLinejoin="round" />
    </svg>
  );
}

/** Значок прокрута колеса (бонусные/купленные спины). */
export function SpinIcon({ size = 18, className, gold }: { size?: number; className?: string; gold?: boolean }) {
  // На цветном фоне иконка берёт цвет текста; золотая — премиум-крутки.
  const c = gold ? '#ffd021' : 'currentColor';
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} aria-hidden style={{ flex: 'none' }}>
      <circle cx="12" cy="12" r="8.2" fill="none" stroke={c} strokeWidth="2.2" />
      <circle cx="12" cy="12" r="2.2" fill={c} />
      <path d="M12 3.8v3.2M12 17v3.2M3.8 12h3.2M17 12h3.2M6.1 6.1l2.3 2.3M15.6 15.6l2.3 2.3M6.1 17.9l2.3-2.3M15.6 8.4l2.3-2.3" stroke={c} strokeWidth="1.6" strokeLinecap="round" />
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
    <button type="button" className="bal-pill shrink-0" aria-label={`Баланс: ${coins} звёзд. Пополнить`} onClick={() => setTopup('balance')}>
      <StarIcon size={24} />
      <CountUp value={coins} />
      <span className="btn btn-primary btn-round h-9 w-9"><Plus size={17} weight="bold" aria-hidden /></span>
    </button>
  );
}

/** Заголовок экрана: крупный заголовок + баланс. */
export function ScreenHeader({ title, coins }: { title: string; coins?: number }) {
  return (
    <header className="mb-4 flex items-center justify-between gap-3">
      <h1 className="large-title min-w-0">
        {title}
        {demoMode && <span className="block text-[12px] tracking-normal text-muted">Демо</span>}
      </h1>
      {coins !== undefined && <CoinBalance coins={coins} />}
    </header>
  );
}

export function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="px-6 py-10 text-center">
      <p className="fatter text-[18px]">{title}</p>
      <p className="mt-1 text-sm text-muted">{text}</p>
    </div>
  );
}

export function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="section px-1 pb-3 pt-3 text-center">
      <div className="fatter text-[27px]">{typeof value === 'number' ? <CountUp value={value} /> : value}</div>
      <div className="mt-0.5 text-[13px] text-muted">{label}</div>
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

/** Серия дней: огоньки за собранные дни, последний день — приз. */
export function StreakDays({ days, target }: { days: number; target: number }) {
  return (
    <div className="days" role="img" aria-label={`Серия: ${Math.min(days, target)} из ${target} дней`}>
      {Array.from({ length: target }, (_, i) => {
        const on = i < days;
        const last = i === target - 1;
        return (
          <span key={i} className={cx('day', on ? 'day-on' : last && 'day-prize')}>
            {on ? <Flame size={23} weight="fill" /> : last ? <Gift size={26} weight="fill" /> : i + 1}
          </span>
        );
      })}
    </div>
  );
}
