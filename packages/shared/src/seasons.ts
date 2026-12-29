import { SEASON_ICONS, type SeasonIcon } from './season-icons.js';

/**
 * Праздничные темы Mini App. Включает админ («Контент и тексты» → «Праздничные темы»), по умолчанию — ни одной.
 * Один источник для Mini App (цвета, узор, частицы), админки (превью) и картинки для сторис.
 */
export interface Tone {
  /** Светлый центр фона, основной и глубокий цвет. */
  a: string;
  b: string;
  c: string;
  card: string;
  card2: string;
  /** Вторичный текст. */
  soft: string;
}

export interface Season {
  id: SeasonId;
  title: string;
  /** Когда уместна — подсказка в админке, сама по датам не включается. */
  when: string;
  greeting: string;
  /** Три палитры: вкладки берут их по очереди. */
  tones: [Tone, Tone, Tone];
  icons: SeasonIcon[];
  /** Что падает (или всплывает) на фоне. */
  particle: { icon: SeasonIcon; colors: string[]; up?: boolean };
}

export const SEASON_IDS = ['newyear', 'valentine', 'march8', 'summer', 'autumn', 'halloween', 'birthday', 'space'] as const;
export type SeasonId = (typeof SEASON_IDS)[number];

const mix = (x: string, y: string, k: number) =>
  '#' + [1, 3, 5].map((i) => Math.round(parseInt(x.slice(i, i + 2), 16) * (1 - k) + parseInt(y.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
const tone = (a: string, b: string, c: string): Tone => ({ a, b, c, card: mix(b, c, 0.4), card2: mix(b, c, 0.62), soft: mix(a, '#ffffff', 0.72) });

export const DEFAULT_TONE: Tone = { a: '#4794ff', b: '#1f58e6', c: '#0c2b9e', card: '#1440bd', card2: '#0f34a0', soft: '#c3d8ff' };

export const SEASONS: Record<SeasonId, Season> = {
  newyear: {
    id: 'newyear', title: 'Новый год', when: 'декабрь — январь', greeting: 'С Новым годом!',
    tones: [tone('#5aa8ff', '#1d4fb8', '#0a1f5c'), tone('#ff6b5e', '#c01f2e', '#5e0a18'), tone('#3fc98a', '#0e7a4b', '#04402a')],
    icons: ['snowflake', 'tree', 'gift', 'bell', 'star'], particle: { icon: 'snowflake', colors: ['#ffffff', '#d9ecff'] },
  },
  valentine: {
    id: 'valentine', title: '14 февраля', when: '7–15 февраля', greeting: 'С Днём влюблённых!',
    tones: [tone('#ff7fab', '#d4245f', '#7a0c35'), tone('#ff6f7d', '#c21f3a', '#600a1d'), tone('#c98bff', '#8a3ad0', '#43146f')],
    icons: ['heart', 'letter', 'heart2', 'balloon', 'sparkle'], particle: { icon: 'heart', colors: ['#ffffff', '#ffc2d4', '#ff9dba'], up: true },
  },
  march8: {
    id: 'march8', title: '8 марта', when: '1–9 марта', greeting: 'С 8 Марта!',
    tones: [tone('#ff9ac2', '#cc3b7c', '#731a45'), tone('#c3a0ff', '#7a4fd0', '#39207a'), tone('#7fdc8f', '#23803f', '#0c4520')],
    icons: ['tulip', 'flower', 'butterfly', 'lotus', 'heart'], particle: { icon: 'flower', colors: ['#ffffff', '#ffd3e6', '#ffe58a'] },
  },
  summer: {
    id: 'summer', title: 'Лето', when: 'июнь — август', greeting: 'Лето!',
    tones: [tone('#3fd0f5', '#0a7aa8', '#044b70'), tone('#ffb24a', '#c25608', '#742f04'), tone('#4fdba0', '#0b7f5b', '#044a37')],
    icons: ['sun', 'icecream', 'island', 'waves', 'sunglasses'], particle: { icon: 'sun', colors: ['#fff3a8', '#ffffff'] },
  },
  autumn: {
    id: 'autumn', title: 'Осень', when: 'сентябрь — ноябрь', greeting: 'Уютной осени!',
    tones: [tone('#ffa04d', '#bd4d0e', '#6b2706'), tone('#e87a5a', '#a83a22', '#571809'), tone('#c9b04a', '#7d6410', '#433505')],
    icons: ['leaf', 'acorn', 'umbrella', 'oak', 'rain'], particle: { icon: 'leaf', colors: ['#ffd27a', '#ff9d57', '#ffe9b8'] },
  },
  halloween: {
    id: 'halloween', title: 'Хэллоуин', when: '25–31 октября', greeting: 'Хэллоуин!',
    tones: [tone('#a06bff', '#5b2bb0', '#220c52'), tone('#ff9136', '#bd4c0a', '#5c2203'), tone('#6bd04f', '#2f7a22', '#123d0c')],
    icons: ['ghost', 'moon', 'cat', 'skull', 'spiral'], particle: { icon: 'ghost', colors: ['#ffffff', '#ffd9a8'], up: true },
  },
  birthday: {
    id: 'birthday', title: 'День рождения', when: 'день рождения бота, круглые даты', greeting: 'У нас праздник!',
    tones: [tone('#ff7ac6', '#cf2b8c', '#74124d'), tone('#6aa0ff', '#2f5fe0', '#14307f'), tone('#9d7bff', '#6a3fd8', '#32188a')],
    icons: ['cake', 'balloon', 'confetti', 'crown', 'gift'], particle: { icon: 'balloon', colors: ['#ffe25a', '#ffffff', '#9fd0ff', '#ffb3dc'], up: true },
  },
  space: {
    id: 'space', title: 'Космос', when: 'в любое время, 12 апреля', greeting: 'Поехали!',
    tones: [tone('#6d7bff', '#3a3fc0', '#141552'), tone('#b06bff', '#7030c0', '#2f0f62'), tone('#3fb8e0', '#126e98', '#06384f')],
    icons: ['planet', 'rocket', 'comet', 'moon', 'alien'], particle: { icon: 'star', colors: ['#ffffff', '#ffe9a3', '#bcd0ff'] },
  },
};

/** «none», пустая строка и неизвестное значение — темы нет. */
export const seasonOf = (id: string | null | undefined): Season | null => (id && (SEASON_IDS as readonly string[]).includes(id) ? SEASONS[id as SeasonId] : null);

const BASE_ICONS: SeasonIcon[] = ['gift', 'star', 'heart', 'plane', 'balloon', 'sparkle', 'crown'];

/** Узор кольцами, как на фоне коллекционных подарков. Цвет — currentColor. */
export function ringPattern(season: Season | null, size = 1200, radii = [80, 130, 180, 232, 288, 346, 406, 470, 536]): string {
  const icons = season?.icons ?? BASE_ICONS;
  let out = '';
  radii.forEach((r, ring) => {
    const n = Math.round(r / 13);
    for (let i = 0; i < n; i++) {
      const a = ((i + (ring % 2) / 2) / n) * Math.PI * 2;
      const s = 27 - ring * 1.35;
      const x = size / 2 + Math.cos(a) * r;
      const y = size / 2 + Math.sin(a) * r;
      const k = (s / 256).toFixed(4);
      out += `<path d="${SEASON_ICONS[icons[(i * 3 + ring * 2) % icons.length]]}" opacity="${Math.max(0.1, 0.36 - ring * 0.03).toFixed(2)}" transform="translate(${x.toFixed(0)} ${y.toFixed(0)}) rotate(${((a * 180) / Math.PI + 90).toFixed(0)}) scale(${k}) translate(-128 -128)"/>`;
    }
  });
  return out;
}
