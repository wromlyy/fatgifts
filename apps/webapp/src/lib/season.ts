import type { CSSProperties } from 'react';
import { ringPattern, seasonOf, type Season, type Tone } from '@fw/shared';
import type { Tab } from '../store';
import { SEASON_ART, svgUrl, tileSvg } from '../ui/seasonArt';
import { safeStorage } from './storage';
import { setChrome } from './tg';

/**
 * Цвет экрана = вкладка + премиум-колесо + праздничная тема из админки.
 * Без темы цвета берутся из styles.css (data-tone, data-premium); тема перекрывает их переменными на <html>.
 */
const CHROME: Record<Tab, string> = { wheel: '#1f58e6', games: '#d6226e', giveaways: '#7535ea', tasks: '#0b8743', friends: '#0a7dab', inventory: '#d04a12', profile: '#40527f' };
/** Соседние вкладки получают разные палитры темы. */
const PALETTE: Record<Tab, 0 | 1 | 2> = { wheel: 0, games: 1, giveaways: 2, tasks: 0, friends: 1, inventory: 2, profile: 0 };
const KEYS: (keyof Tone)[] = ['a', 'b', 'c', 'card', 'card2', 'soft'];

/** ?season=valentine — посмотреть тему, не включая её для игроков (ссылка из админки). */
const preview = (() => {
  try {
    return seasonOf(new URLSearchParams(window.location.search).get('season'))?.id ?? null;
  } catch {
    return null;
  }
})();

const state: { tab: Tab; premium: boolean; season: Season | null } = { tab: 'wheel', premium: false, season: seasonOf(preview ?? safeStorage.get('fw.season')) };

export const currentSeason = (): string => state.season?.id ?? 'none';

export function applyTone(patch: { tab?: Tab; premium?: boolean; season?: string }) {
  const before = state.season;
  if (patch.tab) state.tab = patch.tab;
  if (patch.premium !== undefined) state.premium = patch.premium;
  if (patch.season !== undefined && !preview) {
    state.season = seasonOf(patch.season);
    safeStorage.set('fw.season', state.season?.id ?? 'none');
  }
  const root = document.documentElement;
  root.dataset.tone = state.tab;
  root.toggleAttribute('data-premium', state.premium);
  if (state.season) root.dataset.season = state.season.id;
  else delete root.dataset.season;
  const tone = state.season && !state.premium ? state.season.tones[PALETTE[state.tab]] : null;
  for (const k of KEYS) {
    if (tone) root.style.setProperty(`--${k}`, tone[k]);
    else root.style.removeProperty(`--${k}`);
  }
  if (state.season !== before || (state.season && !root.style.getPropertyValue('--wall'))) {
    const art = state.season && SEASON_ART[state.season.id];
    const images: Record<string, string | null> = {
      '--wall': state.season && svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1200" width="1200" height="1200">${ringPattern(state.season)}</svg>`),
      '--cap': art && svgUrl(art.cap),
      '--garland': art && svgUrl(tileSvg(art.garland, 400, 64)),
      '--garland-glow': art && svgUrl(tileSvg(art.glow, 400, 64)),
    };
    for (const [k, v] of Object.entries(images)) {
      if (v) root.style.setProperty(k, v);
      else root.style.removeProperty(k);
    }
  }
  setChrome(state.premium ? '#c2123f' : tone ? tone.b : CHROME[state.tab]);
}

/** Цвета темы для блока со своим data-tone (экран выигрыша). */
export function toneStyle(tab: Tab): CSSProperties {
  const tone = state.season?.tones[PALETTE[tab]];
  return (tone ? Object.fromEntries(KEYS.map((k) => [`--${k}`, tone[k]])) : {}) as CSSProperties;
}
