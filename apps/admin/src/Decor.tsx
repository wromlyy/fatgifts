import { memo, useEffect, useMemo, useState } from 'react';
import { decorLayout, type DecorDto } from '@fw/shared';
import { API_BASE } from './api';

/** Запасная картинка из Mini App (/prizes/gift.svg), если эмодзи недоступно. */
const FALLBACK = '../prizes/gift.svg';

/** Разбросанные премиум-эмодзи на фоне админки — те же, что в Mini App, но тише. */
export const DecorLayer = memo(function DecorLayer() {
  const [decor, setDecor] = useState<DecorDto | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    fetch(`${API_BASE}/decor`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setDecor(d))
      .catch(() => undefined);
  }, []);
  const spots = useMemo(() => (decor?.enabled ? decorLayout(Math.min(decor.count, 16), decor.items.length, 7) : []), [decor]);
  if (!decor?.enabled || !spots.length) return null;
  // url с сервера — '/api/decor/emoji/…'; приводим к базе API этой страницы.
  const urlOf = (u: string) => (broken ? FALLBACK : `${API_BASE}${u.replace(/^\/api/, '')}`);
  return (
    <div className="decor" aria-hidden>
      {spots.map((s, i) => (
        <img
          key={i}
          src={urlOf((decor.items[s.pick] ?? decor.items[0]).url)}
          alt=""
          width={s.size}
          height={s.size}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setBroken(true)}
          style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.size, height: s.size, opacity: decor.opacity * 0.6 * s.depth, transform: `translate(-50%, -50%) rotate(${s.rotate}deg)` }}
        />
      ))}
    </div>
  );
});
