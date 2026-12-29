import { useEffect, useState, type CSSProperties, type ImgHTMLAttributes } from 'react';

/**
 * Подарок с белой обводкой. Обводка и тень один раз впекаются в картинку: цепочка
 * CSS drop-shadow на десятках подарков тормозит слабые телефоны. Пока картинка готовится
 * или если она с чужого домена или анимирована, работает обычный CSS-фильтр.
 */
const KIND = {
  /** обводка, сдвиг тени, размытие тени, прозрачность тени */
  small: [1.5, 4, 4, 0.26],
  big: [3.5, 14, 14, 0.3],
  flat: [1.5, 0, 0, 0],
} as const;
export type StickerKind = keyof typeof KIND;

interface Baked { url: string; scale: number }
const cache = new Map<string, Promise<Baked | null>>();
const ready = new Map<string, Baked>();
const LIMIT = 80;
/** Без свойства scale (очень старый WebView) картинка с полями вышла бы мельче. */
const supported = typeof CSS !== 'undefined' && CSS.supports?.('scale', '1.1') === true;
/** Ждём свободной минутки: во время вращения и переключения вкладок картинки не готовим. */
const idle = () => new Promise<void>((done) => (window.requestIdleCallback ? window.requestIdleCallback(() => done(), { timeout: 3000 }) : setTimeout(done, 60)));
/** По одной картинке за раз, чтобы не подвешивать экран. */
let queue: Promise<unknown> = Promise.resolve();

function sameOrigin(src: string) {
  try {
    return new URL(src, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

async function bake(src: string, size: number, kind: StickerKind): Promise<Baked | null> {
  const res = await fetch(src);
  if (!res.ok) return null;
  const blob = await res.blob();
  // GIF и анимированный WebP не трогаем: на canvas остался бы один кадр.
  if (blob.type === 'image/gif') return null;
  if (blob.type === 'image/webp') {
    const head = new Uint8Array(await blob.slice(0, 21).arrayBuffer());
    if (String.fromCharCode(...head.subarray(12, 16)) === 'VP8X' && head[20] & 2) return null;
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const [line, drop, blur, alpha] = KIND[kind];
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const pad = line + drop + blur * 2 + 1;
    const full = Math.round((size + pad * 2) * dpr);
    const make = () => {
      const c = document.createElement('canvas');
      c.width = c.height = full;
      return [c, c.getContext('2d')!] as const;
    };
    const k = Math.min(size / img.naturalWidth, size / img.naturalHeight) * dpr;
    const w = img.naturalWidth * k;
    const h = img.naturalHeight * k;
    const [shape, s] = make();
    s.drawImage(img, (full - w) / 2, (full - h) / 2, w, h);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = '#fff';
    s.fillRect(0, 0, full, full);
    const [outline, o] = make();
    const steps = kind === 'big' ? 16 : 8;
    for (let i = 0; i < steps; i++) o.drawImage(shape, Math.cos((i / steps) * Math.PI * 2) * line * dpr, Math.sin((i / steps) * Math.PI * 2) * line * dpr);
    const [out, ctx] = make();
    if (alpha) {
      ctx.shadowColor = `rgba(0,0,0,${alpha})`;
      ctx.shadowBlur = blur * 2 * dpr;
      ctx.shadowOffsetY = drop * dpr;
    }
    ctx.drawImage(outline, 0, 0);
    ctx.shadowColor = 'transparent';
    ctx.drawImage(img, (full - w) / 2, (full - h) / 2, w, h);
    const png = await new Promise<Blob | null>((done) => out.toBlob(done));
    if (!png) return null;
    const baked = URL.createObjectURL(png);
    const warm = new Image();
    warm.src = baked;
    await warm.decode();
    return { url: baked, scale: (size + pad * 2) / size };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function request(key: string, src: string, size: number, kind: StickerKind) {
  let job = cache.get(key);
  if (!job) {
    job = queue.then(idle).then(() => bake(src, size, kind)).catch(() => null);
    queue = job;
    cache.set(key, job);
    void job.then((b) => b && ready.set(key, b));
  }
  return job;
}

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'width' | 'height'> & { src: string; size: number; kind?: StickerKind; style?: CSSProperties };

/** size — сторона картинки в CSS-пикселях; рамку элемента задают className или style. */
export function Sticker({ src, size, kind = 'small', className = '', style, ...rest }: Props) {
  const px = Math.round(size);
  const key = `${kind}:${px}:${src}`;
  const can = supported && px > 0 && sameOrigin(src) && (cache.has(key) || cache.size < LIMIT);
  const [, redraw] = useState(0);
  const baked = ready.get(key);
  useEffect(() => {
    if (!can || ready.has(key)) return;
    let live = true;
    void request(key, src, px, kind).then((b) => live && b && redraw((n) => n + 1));
    return () => {
      live = false;
    };
  }, [can, key, src, px, kind]);
  const css = { small: 'sticker', big: 'sticker-big', flat: 'wheel-gift' }[kind];
  return (
    <img
      {...rest}
      // Новый элемент при смене картинки: иначе запасной src из onError остался бы навсегда.
      key={src}
      src={baked?.url ?? src}
      className={`${css} ${baked ? 'baked' : ''} ${className}`}
      style={baked ? ({ ...style, scale: String(baked.scale) } as CSSProperties) : style}
    />
  );
}
