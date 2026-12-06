/**
 * Облегчённый режим: без blur и дрейфа орбов на слабых устройствах, при низком
 * FPS и при prefers-reduced-motion. Ставит класс `lite` на <html>.
 */
export const reducedMotion =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

function weakDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 2;
}

export function setLite(on: boolean) {
  document.documentElement.classList.toggle('lite', on);
}

export function isLite() {
  return document.documentElement.classList.contains('lite');
}

/** Замер FPS в первые 2 секунды; если в среднем < 45 — включаем лёгкий режим. */
export function initPerformanceMode() {
  if (reducedMotion || weakDevice()) {
    setLite(true);
    return;
  }
  let frames = 0;
  const start = performance.now();
  const loop = (t: number) => {
    frames++;
    if (t - start < 2000) requestAnimationFrame(loop);
    else if ((frames * 1000) / (t - start) < 45) setLite(true);
  };
  requestAnimationFrame(loop);
}
