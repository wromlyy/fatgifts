import type { GameSettings } from './settings.js';

/** Токен темы → CSS-переменная. Один источник правды для Mini App и админки. */
export const THEME_VARS: Record<keyof Omit<GameSettings['theme'], 'orbs'>, string[]> = {
  bg: ['--c-bg'],
  surface: ['--c-surface'],
  text: ['--c-text'],
  textMuted: ['--c-text-muted'],
  accent: ['--c-gold'],
  accentDeep: ['--c-gold-deep'],
  onAccent: ['--c-on-gold'],
  info: ['--c-ice'],
  success: ['--c-success'],
  danger: ['--c-danger'],
};

export const THEME_LABELS: Record<keyof GameSettings['theme'], string> = {
  bg: 'Фон приложения',
  surface: 'Карточки (цвет с прозрачностью)',
  text: 'Основной текст',
  textMuted: 'Вторичный текст',
  accent: 'Акцент (главные кнопки)',
  accentDeep: 'Акцент, тёмный оттенок',
  onAccent: 'Текст на акценте',
  info: 'Информационный цвет',
  success: 'Успех',
  danger: 'Ошибка',
  orbs: 'Светящиеся орбы на фоне',
};

export type Theme = GameSettings['theme'];

/** Минимальный интерфейс документа, чтобы не тянуть lib.dom в общий пакет. */
interface ThemeDoc {
  documentElement: { style: { setProperty(k: string, v: string): void }; setAttribute(k: string, v: string): void; removeAttribute(k: string): void };
  querySelector?(sel: string): { setAttribute(k: string, v: string): void } | null;
}

/**
 * Применить тему: пишет CSS-переменные в <html>. Вызывается только из браузера
 * (webapp/admin); типы DOM здесь не используются, чтобы пакет собирался без lib.dom.
 */
export function applyTheme(theme: Partial<Theme> | null | undefined, doc?: unknown) {
  const d = (doc ?? (globalThis as { document?: ThemeDoc }).document) as ThemeDoc | undefined;
  if (!theme || !d) return;
  const root = d.documentElement;
  for (const [key, vars] of Object.entries(THEME_VARS)) {
    const value = (theme as Record<string, unknown>)[key];
    if (typeof value !== 'string' || !isSafeColor(value)) continue;
    for (const v of vars) root.style.setProperty(v, value);
  }
  if (typeof theme.accent === 'string' && isSafeColor(theme.accent)) {
    root.style.setProperty('--glow-gold', `0 0 0 1px ${withAlpha(theme.accent, 0.45)}, 0 8px 32px ${withAlpha(theme.accentDeep ?? theme.accent, 0.35)}`);
  }
  if (typeof theme.surface === 'string' && isSafeColor(theme.surface)) {
    root.style.setProperty('--glass-fill', `linear-gradient(165deg, ${theme.surface}, ${theme.surface}), linear-gradient(165deg, rgba(255,255,255,0.04), rgba(255,255,255,0))`);
  }
  if (theme.orbs === false) root.setAttribute('data-orbs', 'off');
  else root.removeAttribute('data-orbs');
  if (typeof theme.bg === 'string' && isSafeColor(theme.bg)) {
      d.querySelector?.('meta[name="theme-color"]')?.setAttribute('content', theme.bg);
  }
}

/** Разрешаем только безопасные цветовые значения (без url(), var(), скобок-инъекций). */
export function isSafeColor(value: string): boolean {
  const v = value.trim();
  if (v.length > 64) return false;
  if (/^#([0-9a-fA-F]{3,8})$/.test(v)) return true;
  return /^(rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s/]+\)$/.test(v);
}

/** #RRGGBB → rgba(r,g,b,a); для rgb()/hsl() возвращает исходное значение. */
export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-fA-F]{6})$/.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Нормализует присланную тему: оставляет только известные ключи и безопасные значения. */
export function sanitizeTheme(input: unknown, fallback: Theme): Theme {
  const out: Theme = { ...fallback };
  if (!input || typeof input !== 'object') return out;
  const src = input as Record<string, unknown>;
  for (const key of Object.keys(THEME_LABELS) as (keyof Theme)[]) {
    const v = src[key];
    if (key === 'orbs') {
      if (typeof v === 'boolean') out.orbs = v;
      continue;
    }
    if (typeof v === 'string' && isSafeColor(v)) (out as Record<string, unknown>)[key] = v.trim();
  }
  return out;
}
