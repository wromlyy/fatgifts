import { forwardRef, memo, useImperativeHandle, useMemo, useRef } from 'react';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import type { SectorDto } from '@fw/shared';
import { haptic } from '../lib/tg';
import { reducedMotion } from '../lib/perf';
import { tintOf } from '../ui/common';
import { jitterFromId, sectorAt, spinAngle, targetRotation, TURNS, windupAngle, WINDUP_MS } from './timeline';

export interface WheelHandle {
  /** Запускает замах сразу, затем докручивает до сектора, который вернул сервер. */
  spin(result: Promise<string>): Promise<void>;
}

const SIZE = 400;
const C = SIZE / 2;
const R = 182;

const polar = (deg: number, r: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
};

function wedge(start: number, end: number, r: number) {
  const [x1, y1] = polar(start, r);
  const [x2, y2] = polar(end, r);
  const large = end - start > 180 ? 1 : 0;
  return `M${C} ${C} L${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

const TONES = ['#202023', '#18181b'];
const RARE = new Set(['gem', 'ring', 'cup', 'nft']);
/** Кепка рисуется картинкой премиум-эмодзи; при ошибке загрузки — запасной значок. */
const FALLBACK_CAP = './prizes/cap.svg';

/**
 * Колесо в стиле Telegram: обод — кольцо историй (крутится во время прокрута),
 * центр — самолётик, он же кнопка. Производительность прежняя: вращается HTML-слой
 * через transform, подсветка и «тик» меняются только при смене сектора.
 */
const WheelImpl = forwardRef<WheelHandle, { sectors: SectorDto[]; onHub?(): void; hubLabel?: string; hubDisabled?: boolean; premium?: boolean }>(function Wheel({ sectors, onHub, hubLabel = 'Крутить', hubDisabled, premium }, ref) {
  const root = useRef<HTMLDivElement>(null);
  const rotor = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLDivElement>(null);
  const highlights = useRef<(SVGPathElement | null)[]>([]);
  const rotation = useRef(0);
  const busy = useRef(false);
  const lit = useRef(-1);

  // Визуальная ширина ≠ вероятность: углы только из visualWeight.
  const geo = useMemo(() => {
    const total = sectors.reduce((a, s) => a + s.visualWeight, 0) || 1;
    let acc = 0;
    const starts: number[] = [];
    const ends: number[] = [];
    for (const s of sectors) {
      starts.push((acc / total) * 360);
      acc += s.visualWeight;
      ends.push((acc / total) * 360);
    }
    return { starts, ends };
  }, [sectors]);

  const setRotation = (angle: number) => {
    if (rotor.current) rotor.current.style.transform = `rotate(${angle.toFixed(2)}deg)`;
  };
  const setKick = (kick: number) => {
    if (pointer.current) pointer.current.style.transform = `translateX(-50%) rotate(${(-kick * 16).toFixed(1)}deg)`;
  };
  const light = (idx: number) => {
    if (lit.current === idx) return;
    const prev = highlights.current[lit.current];
    if (prev) prev.style.opacity = '0';
    const next = highlights.current[idx];
    if (next) next.style.opacity = '1';
    lit.current = idx;
  };

  useImperativeHandle(ref, () => ({
    async spin(result) {
      if (busy.current || !sectors.length) return;
      busy.current = true;
      root.current?.classList.add('wheel-spinning');
      const base = rotation.current;
      let lastSector = sectorAt(base, geo.starts, geo.ends);
      let kick = 0;
      let lastFrame = performance.now();

      const onFrame = (angle: number, now: number) => {
        const dt = Math.min(64, now - lastFrame);
        lastFrame = now;
        setRotation(angle);
        const idx = sectorAt(angle, geo.starts, geo.ends);
        if (idx !== lastSector) {
          lastSector = idx;
          kick = 1;
          light(idx);
          haptic.tick();
        }
        if (kick > 0.01) {
          kick *= Math.exp(-dt / 70);
          setKick(kick);
        } else if (kick !== 0) {
          kick = 0;
          setKick(0);
        }
      };

      try {
        const windupStart = performance.now();
        let resolved: string | null = null;
        let failed: unknown = null;
        result.then((id) => (resolved = id)).catch((e) => (failed = e));
        if (!reducedMotion) {
          await new Promise<void>((done) => {
            const step = (now: number) => {
              const t = now - windupStart;
              onFrame(windupAngle(base, t), now);
              if ((t >= WINDUP_MS && (resolved || failed)) || t > 15_000) done();
              else requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          });
        }
        const sectorId = await result;
        const idx = sectors.findIndex((s) => s.id === sectorId);
        if (idx < 0) throw new Error('unknown sector');

        const from = reducedMotion ? base : windupAngle(base, WINDUP_MS);
        const center = (geo.starts[idx] + geo.ends[idx]) / 2;
        const half = (geo.ends[idx] - geo.starts[idx]) / 2;
        const to = targetRotation(from, center, jitterFromId(sectorId, half), reducedMotion ? 1 : TURNS);
        const spinStart = performance.now();
        await new Promise<void>((done) => {
          const step = (now: number) => {
            const { angle, done: finished } = spinAngle(from, to, now - spinStart, reducedMotion);
            onFrame(angle, now);
            if (finished) done();
            else requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
        const settled = ((to % 360) + 360) % 360;
        rotation.current = settled;
        setRotation(settled);
        setKick(0);
        light(idx);
        haptic.impact();
      } catch (err) {
        setRotation(base);
        setKick(0);
        light(-1);
        rotation.current = base;
        throw err;
      } finally {
        busy.current = false;
        root.current?.classList.remove('wheel-spinning');
      }
    },
  }));

  const label = `Колесо: ${sectors.map((s) => s.label).join(', ')}`;
  const big = sectors.length <= 12;

  return (
    <div ref={root} className="relative mx-auto aspect-square w-full max-w-[340px]">
      <div className="wheel-halo" aria-hidden />
      <div className={`wheel-ring${premium ? ' wheel-ring-premium' : ''}`} aria-hidden />
      <div className="absolute inset-[8px] rounded-full bg-[#0b0b0c]" aria-hidden />
      <div ref={rotor} role="img" aria-label={label} className="absolute inset-[14px]" style={{ transform: 'rotate(0deg)', willChange: 'transform', backfaceVisibility: 'hidden' }}>
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-full w-full overflow-visible" aria-hidden>
          {sectors.map((s, i) => {
            const start = geo.starts[i];
            const end = geo.ends[i];
            const mid = (start + end) / 2;
            const [ix, iy] = polar(mid, R * 0.68);
            const empty = s.prize.type === 'EMPTY';
            const size = big ? 62 : 52;
            return (
              <g key={s.id}>
                <path d={wedge(start, end, R)} fill={TONES[i % 2]} />
                {RARE.has(s.prize.slug) && <path d={wedge(start, end, R)} fill="rgba(51,144,236,0.2)" />}
                <path ref={(el) => (highlights.current[i] = el)} d={wedge(start, end, R)} fill="rgba(90,200,250,0.18)" style={{ opacity: 0, transition: 'opacity 140ms linear' }} />
                {empty ? (
                  <g transform={`rotate(${mid} ${ix} ${iy})`}>
                    <rect x={ix - 26} y={iy - 13} width={52} height={26} rx={13} fill="#2c2c2e" />
                    <text x={ix} y={iy + 5} textAnchor="middle" fill="#98989f" fontSize={14} fontWeight={600} fontFamily="-apple-system, Roboto, sans-serif">
                      мимо
                    </text>
                  </g>
                ) : (
                  <>
                    <circle cx={ix} cy={iy} r={size * 0.56} fill={`rgba(${tintOf(s.prize.slug)},0.22)`} />
                    <image
                      href={s.prize.imageUrl}
                      x={ix - size / 2}
                      y={iy - size / 2}
                      width={size}
                      height={size}
                      transform={`rotate(${mid} ${ix} ${iy})`}
                      preserveAspectRatio="xMidYMid meet"
                      onError={(e) => {
                        if (s.prize.type === 'CAPS') e.currentTarget.setAttribute('href', FALLBACK_CAP);
                      }}
                    />
                  </>
                )}
              </g>
            );
          })}
          {geo.starts.map((a, i) => {
            const [x0, y0] = polar(a, 62);
            const [x, y] = polar(a, R);
            return <line key={i} x1={x0} y1={y0} x2={x} y2={y} stroke="#000" strokeOpacity={0.55} strokeWidth={2} />;
          })}
          <circle cx={C} cy={C} r={64} fill="#0e0e10" />
        </svg>
      </div>

      <button type="button" className="wheel-hub" onClick={onHub} disabled={hubDisabled} aria-label={hubLabel}>
        <PaperPlaneTilt size={30} weight="fill" aria-hidden />
        <span>{hubLabel}</span>
      </button>

      <div ref={pointer} className="pointer-events-none absolute left-1/2 top-[-6px] z-[4] h-[11%] w-[8%]" style={{ transform: 'translateX(-50%)', transformOrigin: '50% 25%', willChange: 'transform', filter: 'drop-shadow(0 3px 6px rgba(0,0,0,.6))' }}>
        <svg viewBox="0 0 30 38" className="h-full w-full" aria-hidden>
          <path d="M15 37 3.6 17.4A12.5 12.5 0 1 1 26.4 17.4z" fill="#fff" />
          <circle cx={15} cy={12.5} r={6} fill="#3390EC" />
        </svg>
      </div>
    </div>
  );
});

export const Wheel = memo(WheelImpl);
