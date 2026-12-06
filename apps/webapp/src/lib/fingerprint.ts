/**
 * Компоненты отпечатка устройства для антифрода. Это только сигнал для
 * скоринга на сервере (сам хэш считает сервер). Схема совпадает с
 * DeviceComponentsSchema в apps/api/src/risk/fingerprint.service.ts.
 */
import { tg } from './tg';

async function sha(text: string): Promise<string> {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  } catch {
    // Небезопасный контекст: простой FNV-1a
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(16);
  }
}

function canvasData(): string {
  try {
    const c = document.createElement('canvas');
    c.width = 220;
    c.height = 40;
    const ctx = c.getContext('2d');
    if (!ctx) return '';
    ctx.textBaseline = 'top';
    ctx.font = '16px Arial';
    ctx.fillStyle = '#f5c518';
    ctx.fillRect(10, 5, 80, 20);
    ctx.fillStyle = '#0b0f14';
    ctx.fillText('Колесо Фортуны 42', 4, 8);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = 'rgba(127,179,255,0.6)';
    ctx.beginPath();
    ctx.arc(160, 20, 16, 0, Math.PI * 2);
    ctx.fill();
    return c.toDataURL();
  } catch {
    return '';
  }
}

function webgl(): string {
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl') ?? c.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return `${vendor}|${renderer}`.slice(0, 250);
  } catch {
    return '';
  }
}

async function audio(): Promise<string> {
  try {
    const Ctx = (window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
    if (!Ctx) return '';
    const ctx = new Ctx(1, 4410, 44100);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 10000;
    const comp = ctx.createDynamicsCompressor();
    osc.connect(comp);
    comp.connect(ctx.destination);
    osc.start(0);
    const buf = await Promise.race([ctx.startRendering(), new Promise<null>((r) => setTimeout(() => r(null), 400))]);
    if (!buf) return '';
    const data = buf.getChannelData(0);
    let sum = 0;
    for (let i = 4000; i < 4400; i++) sum += Math.abs(data[i]);
    return sum.toFixed(6);
  } catch {
    return '';
  }
}

export interface DeviceComponents {
  canvas?: string;
  webgl?: string;
  audio?: string;
  screen?: string;
  timezone?: string;
  language?: string;
  userAgent?: string;
  platform?: string;
  tgPlatform?: string;
  cores?: number;
  memory?: number;
  touch?: number;
}

export async function collectDevice(): Promise<DeviceComponents> {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    canvas: await sha(canvasData()),
    webgl: webgl() || undefined,
    audio: (await audio()) || undefined,
    screen: `${screen.width}x${screen.height}x${window.devicePixelRatio}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone?.slice(0, 64),
    language: navigator.language?.slice(0, 32),
    userAgent: navigator.userAgent.slice(0, 500),
    platform: (navigator.platform || '').slice(0, 64),
    tgPlatform: tg?.platform?.slice(0, 32),
    cores: nav.hardwareConcurrency,
    memory: nav.deviceMemory,
    touch: navigator.maxTouchPoints,
  };
}
