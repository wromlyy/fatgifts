import { useEffect, useRef, useState } from 'react';
import { animate, motion, useReducedMotion } from 'framer-motion';

/** Count-up числа: анимирует текст, а не layout. */
export function CountUp({ value, className, duration = 0.7 }: { value: number; className?: string; duration?: number }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  useEffect(() => {
    if (reduce || prev.current === value) {
      setShown(value);
      prev.current = value;
      return;
    }
    const c = animate(prev.current, value, { duration, ease: [0.22, 1, 0.36, 1], onUpdate: (v) => setShown(Math.round(v)) });
    prev.current = value;
    return () => c.stop();
  }, [value, reduce, duration]);
  return <span className={`tabular ${className ?? ''}`}>{shown.toLocaleString('ru-RU')}</span>;
}

/** Прогресс-бар на transform: scaleX (без перерасчёта layout). */
export function Progress({ value, max, label, tone = 'gold' }: { value: number; max: number; label: string; tone?: 'gold' | 'ice' }) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)} className="h-3 w-full overflow-hidden rounded-full bg-[var(--track)]">
      <motion.div
        className={`h-full origin-left rounded-full ${tone === 'gold' ? 'bg-[#ffc91f]' : 'bg-[#2fbf62]'}`}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: ratio }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
      />
    </div>
  );
}

/** Stagger-контейнер списков. */
export const listVariants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05 } },
};
export const itemVariants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } },
};

const COLORS = ['#ffd021', '#ffffff', '#ff5c8a', '#46d37c', '#1f58e6'];

/**
 * Конфетти на canvas для модалки выигрыша. Один rAF-цикл, пул частиц,
 * DPR ограничен 2, остановка через 1.8 с. При reduced motion не рисуется.
 */
export function GoldBurst({ play }: { play: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!play || reduce) return;
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    const N = 90;
    const px = new Float32Array(N), py = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N), sz = new Float32Array(N), hue = new Float32Array(N);
    // детерминированный разброс (без Math.random в кадре)
    let seed = 1337;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < N; i++) {
      const a = rnd() * Math.PI * 2;
      const sp = 2 + rnd() * 5.5;
      px[i] = w / 2;
      py[i] = h * 0.42;
      vx[i] = Math.cos(a) * sp;
      vy[i] = Math.sin(a) * sp - 2.5;
      sz[i] = 1.4 + rnd() * 2.6;
      hue[i] = rnd();
    }
    const start = performance.now();
    let raf = 0;
    const frame = (t: number) => {
      const e = (t - start) / 1000;
      ctx.clearRect(0, 0, w, h);
      const alpha = Math.max(0, 1 - e / 1.8);
      for (let i = 0; i < N; i++) {
        // аналитическая траектория от времени, без накопления дрейфа
        const k = e * 60;
        const x = px[i] + vx[i] * k * 0.9;
        const y = py[i] + vy[i] * k * 0.9 + 0.09 * k * k;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = COLORS[Math.floor(hue[i] * COLORS.length)];
        const s = sz[i] * 2.4;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(hue[i] * 6 + k * 0.05);
        ctx.fillRect(-s / 2, -s, s, s * (i % 2 ? 1 : 1.8));
        ctx.restore();
      }
      if (e < 1.8) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [play, reduce]);
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}
