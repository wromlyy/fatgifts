import { safeStorage } from './storage';

/**
 * Лёгкий режим для слабых телефонов: класс `lite` на <html> убирает бесконечные анимации,
 * размытые тени и часть частиц. Включается по классу устройства из Telegram, по памяти и ядрам,
 * при prefers-reduced-motion и по замеру кадров (на старте и во время вращения колеса).
 */
export const reducedMotion =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

const KEY = 'fw.lite';
const SLOW_FPS = 45;

function weakDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  // Telegram для Android дописывает класс устройства: «Telegram-Android/11.3 (…; SDK 30; LOW)».
  if (/Telegram-Android\/[^)]*;\s*LOW\)/i.test(nav.userAgent)) return true;
  // Android до 9 включительно — почти всегда старое железо.
  const android = Number(/Android (\d+)/.exec(nav.userAgent)?.[1] ?? 99);
  return android <= 9 || (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3;
}

export function setLite(on: boolean) {
  document.documentElement.classList.toggle('lite', on);
}

export function isLite() {
  return document.documentElement.classList.contains('lite');
}

/** Замер показал мало кадров: включаем лёгкий режим до закрытия приложения. */
export function reportFps(frames: number, ms: number) {
  if (isLite() || ms < 1000 || document.hidden || (frames * 1000) / ms >= SLOW_FPS) return;
  setLite(true);
  safeStorage.set(KEY, '1');
}

function measure(ms: number): Promise<void> {
  return new Promise((done) => {
    let frames = 0;
    let start = 0;
    const loop = (t: number) => {
      if (!start) start = t;
      else frames++;
      // Свернули приложение — замер не считается.
      if (document.hidden) return done();
      if (t - start < ms) requestAnimationFrame(loop);
      else {
        reportFps(frames, t - start);
        done();
      }
    };
    requestAnimationFrame(loop);
  });
}

export function initPerformanceMode() {
  if (reducedMotion || weakDevice() || safeStorage.get(KEY)) {
    setLite(true);
    return;
  }
  // Первая секунда уходит на загрузку, она не показательна.
  setTimeout(() => void measure(2000), 1500);
  setTimeout(() => void measure(2000), 12_000);
}
