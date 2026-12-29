import { DEFAULT_TONE, ringPattern, SEASON_ICONS, type Season } from '@fw/shared';
import { GLYPHS } from './story-glyphs';

/** Картинка 1080×1920 для сторис: подарок-стикер на фоне темы, название и ссылка на бота. */
export const STORY_WIDTH = 1080;
const H = 1920;
const TRACK = -22;

const glyphs = (text: string) => [...text.replace(/\u00a0/g, ' ')].flatMap((c) => (GLYPHS[c] ? [GLYPHS[c]] : []));
const widthOf = (text: string) => glyphs(text).reduce((n, [w]) => n + w + TRACK, 0) / 1000;

/** Строка по центру x; не помещается — кегль уменьшается. */
function line(text: string, y: number, size: number, fill: string, max = 940, x = STORY_WIDTH / 2) {
  const w = widthOf(text);
  if (!w) return '';
  const s = Math.min(size, max / w);
  let at = 0;
  const body = glyphs(text)
    .map(([adv, d]) => {
      const p = d ? `<path transform="translate(${at} 0)" d="${d}"/>` : '';
      at += adv + TRACK;
      return p;
    })
    .join('');
  return `<g fill="${fill}" transform="translate(${(x - (w * s) / 2).toFixed(1)} ${y}) scale(${(s / 1000).toFixed(5)} ${(-s / 1000).toFixed(5)})">${body}</g>`;
}

/** Длинное название делится на две строки примерно пополам. */
export function splitTitle(name: string): string[] {
  const words = name.trim().split(/\s+/);
  if (words.length < 2 || widthOf(name) * 120 <= 940) return [name.trim()];
  let best = 1;
  for (let i = 1; i < words.length; i++) {
    const worst = (k: number) => Math.max(widthOf(words.slice(0, k).join(' ')), widthOf(words.slice(k).join(' ')));
    if (worst(i) < worst(best)) best = i;
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}

const icon = (d: string, x: number, y: number, size: number, fill: string, rotate = 0, opacity = 1) =>
  `<path d="${d}" fill="${fill}" opacity="${opacity}" transform="translate(${x} ${y}) rotate(${rotate}) scale(${(size / 256).toFixed(4)}) translate(-128 -128)"/>`;

export function storySvg({ name, appName, link, image, season }: { name: string; appName: string; link: string; /** PNG подарка. */ image: Buffer | null; season: Season | null }): string {
  const t = season?.tones[0] ?? DEFAULT_TONE;
  const cx = STORY_WIDTH / 2;
  const cy = 1010;
  const title = splitTitle(name);
  const titleY = title.length > 1 ? 480 : 540;
  const gift = image
    ? `<image x="${cx - 290}" y="${cy - 290}" width="580" height="580" href="data:image/png;base64,${image.toString('base64')}"/>`
    : icon(SEASON_ICONS.gift, cx, cy, 520, '#ffd021');
  // Частицы темы вокруг подарка; без темы — конфетти-звёзды.
  const bits = Array.from({ length: 22 }, (_, i) => {
    const a = i * 2.399;
    const r = 430 + ((i * 97) % 330);
    const x = cx + Math.cos(a) * r * 0.86;
    const y = cy + Math.sin(a) * r;
    if (y < 660 || y > 1370 || x < 30 || x > 1050) return '';
    const colors = season?.particle.colors ?? ['#ffd021', '#ffffff', '#ff9dba'];
    return icon(SEASON_ICONS[season?.particle.icon ?? 'star'], Math.round(x), Math.round(y), 44 + ((i * 13) % 40), colors[i % colors.length], (i * 47) % 360, 0.92);
  }).join('');
  const pill = Math.min(900, widthOf(link) * 54 + 120);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${STORY_WIDTH} ${H}" width="${STORY_WIDTH}" height="${H}">
<defs><radialGradient id="bg" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="1150"><stop offset="0" stop-color="${t.a}"/><stop offset=".5" stop-color="${t.b}"/><stop offset="1" stop-color="${t.c}"/></radialGradient>
<filter id="st" x="-20%" y="-20%" width="140%" height="150%"><feMorphology in="SourceAlpha" operator="dilate" radius="11" result="fat"/><feFlood flood-color="#ffffff" result="w"/><feComposite in="w" in2="fat" operator="in" result="edge"/><feGaussianBlur in="fat" stdDeviation="22" result="blur"/><feOffset in="blur" dy="30" result="off"/><feFlood flood-color="#000000" flood-opacity=".34" result="k"/><feComposite in="k" in2="off" operator="in" result="shadow"/><feMerge><feMergeNode in="shadow"/><feMergeNode in="edge"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
<rect width="${STORY_WIDTH}" height="${H}" fill="url(#bg)"/>
<g fill="${t.c}" transform="translate(${cx} ${cy}) scale(2.1) translate(-600 -600)">${ringPattern(season, 1200, [180, 232, 288, 346, 406, 470])}</g>
${bits}
${line(season?.greeting ?? 'Мой подарок', titleY - 130, 62, t.soft)}
${title.map((s, i) => line(s, titleY + i * 122, 128, '#ffffff')).join('')}
<g filter="url(#st)">${gift}</g>
${line(appName, 1470, 60, '#ffffff', 860)}
<rect x="${cx - pill / 2}" y="1516" width="${pill}" height="112" rx="56" fill="#e79b00"/><rect x="${cx - pill / 2}" y="1510" width="${pill}" height="108" rx="54" fill="#ffd021"/>
${line(link, 1583, 54, '#3b2300', pill - 80)}
</svg>`;
}
