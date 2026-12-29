import { forwardRef, memo, useImperativeHandle, useMemo, useRef } from 'react';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import type { SectorDto } from '@fw/shared';
import { haptic } from '../lib/tg';
import { reducedMotion, reportFps } from '../lib/perf';
import { backdropOf } from '../ui/common';
import { SEASON_ICONS, seasonOf } from '@fw/shared';
import { SeasonHat, WheelDecor } from '../ui/Season';
import { Sticker } from '../ui/Sticker';
import { useApp } from '../store';
import { jitterFromId, sectorAt, spinAngle, targetRotation, TURNS, windupAngle, WINDUP_MS } from './timeline';

export interface WheelHandle {
  /** Запускает замах сразу, затем докручивает до сектора, который вернул сервер. */
  spin(result: Promise<string>): Promise<void>;
}

const SIZE = 400;
const C = SIZE / 2;
const R = 200;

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

/** Кепка рисуется картинкой премиум-эмодзи; при ошибке загрузки — запасной значок. */
const FALLBACK_CAP = './prizes/cap.svg';

/**
 * Колесо: надутый обод, сектор — фон своего подарка, подарок — стикер, центр — самолётик,
 * он же кнопка. Вращается HTML-слой через transform: сектора и подарки — одна готовая
 * текстура, подсветка сектора лежит отдельным слоем и их не перерисовывает.
 */
const WheelImpl = forwardRef<WheelHandle, { sectors: SectorDto[]; onHub?(): void; hubLabel?: string; hubDisabled?: boolean; premium?: boolean }>(function Wheel({ sectors, onHub, hubLabel = 'Крутить', hubDisabled, premium }, ref) {
  const root = useRef<HTMLDivElement>(null);
  const rotor = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLDivElement>(null);
  const season = useApp((s) => s.season);
  const icons = seasonOf(season)?.icons;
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
        let frames = 0;
        await new Promise<void>((done) => {
          const step = (now: number) => {
            const { angle, done: finished } = spinAngle(from, to, now - spinStart, reducedMotion);
            onFrame(angle, now);
            frames++;
            if (finished) done();
            else requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
        reportFps(frames, performance.now() - spinStart);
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
  // Чем больше секторов, тем мельче подарок — чтобы стикер не вылезал из клина.
  const size = sectors.length <= 10 ? 18 : sectors.length <= 14 ? 15.5 : 13;
  const at = (i: number) => {
    const mid = (geo.starts[i] + geo.ends[i]) / 2;
    const [x, y] = polar(mid, R * 0.69);
    return { mid, x, y };
  };

  return (
    <div ref={root} className={`wheel ${premium ? 'wheel-premium' : ''} relative mx-auto aspect-square w-full max-w-[372px]`}>
      <div className="wheel-rim" aria-hidden />
      <div ref={rotor} role="img" aria-label={label} className="absolute inset-[20px]" style={{ transform: 'rotate(0deg)', willChange: 'transform', backfaceVisibility: 'hidden' }}>
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 h-full w-full" aria-hidden>
          <defs>
            {sectors.map((s, i) => {
              const { x, y } = at(i);
              const [light, dark] = s.prize.type === 'EMPTY' ? ['var(--miss1)', 'var(--miss2)'] : backdropOf(s.prize.slug);
              return (
                <radialGradient key={s.id} id={`sec-${s.id}`} gradientUnits="userSpaceOnUse" cx={x} cy={y} r={R * 0.56}>
                  <stop offset="0" style={{ stopColor: light }} />
                  <stop offset="1" style={{ stopColor: dark }} />
                </radialGradient>
              );
            })}
          </defs>
          {sectors.map((s, i) => {
            const { mid, x, y } = at(i);
            const path = wedge(geo.starts[i], geo.ends[i], R);
            return (
              <g key={s.id}>
                <path d={path} fill={`url(#sec-${s.id})`} />
                {s.prize.type === 'EMPTY' && icons && (
                  <path d={SEASON_ICONS[icons[i % icons.length]]} fill="#fff" fillOpacity={0.3} transform={`rotate(${mid} ${C} ${C}) translate(${C} ${C - R * 0.47}) scale(.11) translate(-128 -128)`} />
                )}
                {s.prize.type === 'EMPTY' && (
                  <text x={x} y={y + 6} textAnchor="middle" transform={`rotate(${mid} ${x} ${y})`} fontSize={sectors.length <= 14 ? 18 : 15} fontWeight={800} style={{ fill: 'var(--soft)', fontFamily: 'var(--fat)' }}>
                    Мимо
                  </text>
                )}
              </g>
            );
          })}
          {geo.starts.map((a, i) => {
            const [x, y] = polar(a, R);
            return <line key={i} x1={C} y1={C} x2={x} y2={y} stroke="#fff" strokeWidth={4} />;
          })}
        </svg>
        <div className="absolute inset-0" aria-hidden>
          {sectors.map((s, i) => {
            if (s.prize.type === 'EMPTY') return null;
            const { mid, x, y } = at(i);
            return (
              <Sticker
                key={s.id}
                kind="flat"
                size={(size / 100) * 332}
                src={s.prize.imageUrl}
                alt=""
                draggable={false}
                style={{ width: `${size}%`, height: `${size}%`, left: `${(x / SIZE) * 100}%`, top: `${(y / SIZE) * 100}%`, transform: `translate(-50%, -50%) rotate(${mid}deg)` }}
                onError={(e) => {
                  if (s.prize.type === 'CAPS' && !e.currentTarget.src.endsWith('cap.svg')) e.currentTarget.src = FALLBACK_CAP;
                }}
              />
            );
          })}
        </div>
        {/* Подсветка — свой слой: иначе на каждом щелчке перерисовывались бы все сектора. */}
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="wheel-lights absolute inset-0 h-full w-full" style={{ willChange: 'transform' }} aria-hidden>
          {sectors.map((s, i) => (
            <path key={s.id} ref={(el) => (highlights.current[i] = el)} d={wedge(geo.starts[i], geo.ends[i], R)} fill="#fff" fillOpacity={0.2} style={{ opacity: 0 }} />
          ))}
        </svg>
      </div>

      <WheelDecor id={season} />

      <button type="button" className="wheel-hub" onClick={onHub} disabled={hubDisabled} aria-label={hubLabel}>
        <PaperPlaneTilt size={32} weight="fill" aria-hidden />
        <span>{hubLabel}</span>
      </button>

      <div ref={pointer} className="pointer-events-none absolute left-1/2 top-[-16px] z-[4] w-[50px]" style={{ transform: 'translateX(-50%)', transformOrigin: '50% 35%', willChange: 'transform' }}>
        <svg viewBox="0 0 54 62" className="block w-full overflow-visible" aria-hidden>
          <path d="M27 57C22 46 6 38 6 23a21 19 0 0 1 42 0C48 38 32 46 27 57Z" fill="#000" stroke="#000" strokeWidth={5} opacity={0.2} transform="translate(0 4)" />
          <path d="M27 57C22 46 6 38 6 23a21 19 0 0 1 42 0C48 38 32 46 27 57Z" fill="#FFD021" stroke="#fff" strokeWidth={5} strokeLinejoin="round" />
          <circle cx={27} cy={23} r={7.5} fill="#fff" />
        </svg>
        <SeasonHat id={season} className="pointer-hat" />
      </div>
    </div>
  );
});

export const Wheel = memo(WheelImpl);
