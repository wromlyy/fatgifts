import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CollectibleDto, MeDto, PrizeDto } from '@fw/shared';
import { GlassButton, cx } from '../ui/glass';
import { PrizeImage } from '../ui/common';
import { setMe } from '../hooks';
import { post, randomKey } from '../lib/api';
import { haptic } from '../lib/tg';
import { plural } from '../lib/format';
import { errorText, useApp } from '../store';

/**
 * Кепки: выпадают на колесе вместо звёзд. Собрал target штук (по умолчанию 4) —
 * забираешь подарок (по умолчанию Мишку). Иконка — премиум-эмодзи из настроек.
 */
export function CapsCard({ me, c }: { me: MeDto; c?: CollectibleDto }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const col = c ?? { id: 'caps', ...me.caps, emojiId: null };
  const { count, target, reward, iconUrl } = col;
  const ready = count >= target && Boolean(reward);
  const shown = Math.min(count, target);

  const claim = async () => {
    setBusy(true);
    try {
      const r = await post<{ prize: PrizeDto; me: MeDto }>('/caps/claim', { key: randomKey(), collectibleId: col.id });
      setMe(r.me);
      haptic.success();
      toast(`«${r.prize?.name ?? reward?.name}» уже в инвентаре!`, 'success');
      qc.invalidateQueries({ queryKey: ['inventory'] });
    } catch (err) {
      haptic.error();
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cx('section mt-2.5 p-3.5', ready && 'paper')}>
      <div className="flex items-center gap-3">
        {reward && <PrizeImage prize={reward} size={66} />}
        <div className="min-w-0 flex-1">
          <div className="fatter text-[18px]">
            {ready ? `Подарок «${reward?.name}» ваш — заберите его!` : `${col.name}: ${target} = ${reward?.name ?? '…'}`}
          </div>
          <div className="mt-1 text-[13px] text-muted">
            Собрано {count} из {target}. Выпадают на колесе
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-1.5" role="img" aria-label={`Собрано ${shown} из ${target}`}>
        {Array.from({ length: Math.min(target, 10) }, (_, i) => (
          <span key={i} className="grid h-[54px] min-w-0 flex-1 place-items-center rounded-[18px]" style={{ background: i < shown ? '#fff' : 'var(--section-2)', boxShadow: i < shown ? 'inset 0 -4px 0 #c4d3f5' : undefined, maxWidth: 90 }}>
            <img
              src={iconUrl}
              alt=""
              width={38}
              height={38}
              className="h-auto max-h-[38px] w-[72%] max-w-[38px] object-contain"
              style={{ opacity: i < shown ? 1 : 0.25, filter: i < shown ? undefined : 'grayscale(1)' }}
              onError={(e) => {
                if (!e.currentTarget.src.endsWith('cap.svg')) e.currentTarget.src = './prizes/cap.svg';
              }}
            />
          </span>
        ))}
        {target > 10 && <span className="text-[13px] text-muted tabular">{shown}/{target}</span>}
      </div>
      {ready && (
        <GlassButton variant="gold" className="mt-3 w-full" disabled={busy} onClick={claim}>
          {busy ? 'Забираем…' : `Забрать подарок «${reward?.name}»`}
        </GlassButton>
      )}
    </div>
  );
}
