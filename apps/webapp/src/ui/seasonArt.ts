import type { SeasonId } from '@fw/shared';

/**
 * Рисунки праздничных тем: «шапка» на кнопках и карточках, обод колеса, гирлянда сверху,
 * сцена у таб-бара, головной убор на аватарке и указателе. Всё — статичные SVG-строки.
 */
export interface SeasonArt {
  /** Полоса 120×30 для border-image: 30 | 60 (повтор) | 30. */
  cap: string;
  /** Слой 372×372 поверх обода; может выходить за край. */
  wheel: string;
  /** Плитка 400×64, повторяется по ширине; glow — мигающий слой. */
  garland: string;
  glow: string;
  /** Сцена 400×190, низ — низ экрана. */
  scene: string;
  /** Убор 60×50, садится на круг снизу. */
  hat: string;
}

const N = (v: number) => v.toFixed(1);
const many = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('');
const at = (x: number, y: number, s: number, r: number, body: string) => `<g transform="translate(${N(x)} ${N(y)}) rotate(${N(r)}) scale(${s})">${body}</g>`;
const circle = (x: number, y: number, r: number, fill: string, more = '') => `<circle cx="${N(x)}" cy="${N(y)}" r="${r}" fill="${fill}" ${more}/>`;
const path = (d: string, fill: string, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;
const line = (d: string, stroke: string, w: number, more = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
/** Точка на окружности обода: 0° — верх. */
const rim = (deg: number, r = 175) => [186 + Math.sin((deg * Math.PI) / 180) * r, 186 - Math.cos((deg * Math.PI) / 180) * r] as const;
const around = (n: number, f: (i: number, deg: number, x: number, y: number) => string, r = 175) => many(n, (i) => { const d = ((i + 0.5) / n) * 360; const [x, y] = rim(d, r); return f(i, d, x, y); });

// ---------------------------------------------------------------- Детали (центр — 0,0)
const heart = (fill: string, hi = '#fff') => path('M0 9C-13 0-10-10-4.500-10-1.500-10 0-7 0-6 0-7 1.500-10 4.500-10 10-10 13 0 0 9Z', fill) + path('M-6.500-5.500C-6-7.500-4.500-8-3.500-7.800', 'none', `stroke="${hi}" stroke-width="1.8" stroke-linecap="round" opacity=".8"`);
const flower = (petal: string, core = '#ffd021', dark = 'rgba(0,0,0,.12)') => many(5, (i) => `<ellipse cy="-6.500" rx="4.600" ry="6" fill="${petal}" stroke="${dark}" stroke-width=".7" transform="rotate(${i * 72})"/>`) + circle(0, 0, 3.6, core);
const leafS = (fill: string, vein: string) => path('M0 11C-9 5-9-5 0-13 9-5 9 5 0 11Z', fill) + line('M0 14V-8M0 3L-4-1M0 3L4-1', vein, 1.2);
const maple = (fill: string, vein: string) => path('M0 13L-1.500 6-9 8-7 3-13-2-9-3-10-8-5-6-4-9 0-14 4-9 5-6 10-8 9-3 13-2 7 3 9 8 1.500 6Z', fill, 'stroke-linejoin="round"') + line('M0 13V-7M0 3L-7-2M0 3L7-2', vein, 1.1);
const bulb = (fill: string) => `<rect x="-3" y="-3" width="6" height="5" rx="1.500" fill="#2f6b45"/>` + path('M0 17C-6 13-6 4-3 2H3C6 4 6 13 0 17Z', fill) + path('M-2.500 5C-3.500 8-3 10-2.500 11', 'none', 'stroke="#fff" stroke-width="1.500" stroke-linecap="round" opacity=".85"');
const starS = (fill: string) => path('M0-11L3-3.600 11-3 5 2.200 7 10 0 5.700-7 10-5 2.200-11-3-3-3.600Z', fill, 'stroke-linejoin="round"');
const pumpkin = '<ellipse cy="2" rx="19" ry="14" fill="#e06a10"/><ellipse cx="-9" cy="2" rx="9" ry="13" fill="#f58220"/><ellipse cx="9" cy="2" rx="9" ry="13" fill="#f58220"/><ellipse cy="2" rx="8" ry="14" fill="#ff9a3a"/><path d="M-2-11C-3-17 1-19 5-19L4-15C2-15 2-12 2-11Z" fill="#4c7a22"/><path d="M-10-1L-5-6-3 0ZM10-1L5-6 3 0ZM-11 5C-6 13 6 13 11 5L7 6 5 9 2 6-2 6-5 9-7 6Z" fill="#4a1a00"/>';
const bat = '<path d="M0-3C2-7 3-7 3-4 8-10 16-9 20-3 15-4 13-1 12 3 9 0 6 1 5 5 3 3 1 4 0 7-1 4-3 3-5 5-6 1-9 0-12 3-13-1-15-4-20-3-16-9-8-10-3-4-3-7-2-7 0-3Z" fill="#1c0d33"/><circle cx="-1.500" cy="-1.500" r=".8" fill="#ffd021"/><circle cx="1.500" cy="-1.500" r=".8" fill="#ffd021"/>';
const balloon = (fill: string) => line('M0 16C4 26-4 32 1 44', 'rgba(255,255,255,.75)', 1.4) + `<ellipse rx="13" ry="16" fill="${fill}"/>` + path('M-3 15H3L0 11Z', fill) + '<ellipse cx="-5" cy="-6" rx="3" ry="5" fill="#fff" opacity=".5" transform="rotate(20 -5 -6)"/>';
const gift = (box: string, bow: string) => `<rect x="-16" y="-14" width="32" height="28" rx="4" fill="${box}"/><rect x="-19" y="-19" width="38" height="10" rx="3" fill="${box}"/><rect x="-19" y="-11" width="38" height="3" fill="#000" opacity=".14"/><rect x="-4" y="-19" width="8" height="33" fill="${bow}"/><path d="M0-19C-14-34-20-19 0-19 20-19 14-34 0-19Z" fill="none" stroke="${bow}" stroke-width="5" stroke-linejoin="round"/>`;
const planet = (a: string, b: string, ring: string) => circle(0, 0, 14, a) + path('M-13.500-4C-4 1 6 0 13-6 11-12 5-14 0-14-7-14-12-9-13.500-4Z', b) + `<ellipse rx="24" ry="6" fill="none" stroke="${ring}" stroke-width="3.500" transform="rotate(-18)" stroke-dasharray="54 24 60 0" stroke-dashoffset="52"/>`;

/** Дуга-шапка на ободе: гладкий верх, потёки вниз. */
function arcCap(from: number, to: number, fill: string, shade: string, { r = 175, lift = 17, drip = 15, seed = 1 } = {}) {
  const span = to - from;
  const n = Math.max(4, Math.round(span / 8));
  const pt = (t: number, rad: number) => { const [x, y] = rim(from + span * t, rad); return `${N(x)} ${N(y)}`; };
  const shape = (extra: number) => {
    let d = `M${pt(0, r)}`;
    for (let i = 1; i <= 18; i++) { const t = i / 18; d += `L${pt(t, r + (lift + Math.sin(t * 17 + seed) * 1.6) * Math.pow(Math.sin(Math.PI * t), 0.42))}`; }
    for (let i = n - 1; i >= 0; i--) {
      const t0 = i / n, tm = (i + 0.5) / n;
      const edge = Math.pow(Math.sin(Math.PI * tm), 0.5);
      const deep = r - extra - edge * (drip * (0.35 + 0.65 * Math.abs(Math.sin(i * 2.3 + seed * 1.7))) + 3);
      const near = r - extra - (i === 0 ? 0 : 5 * edge);
      d += `C${pt(tm + 0.36 / n, deep)} ${pt(tm - 0.36 / n, deep)} ${pt(t0, near)}`;
    }
    return d + 'Z';
  };
  return path(shape(2.6), shade) + path(shape(0), fill);
}

/** Полоса с потёками для кнопок и карточек. */
function strip(fill: string, shade: string, top = '') {
  const d = 'M3 13C0 5 8 2 17 3 23 3.600 26 2 30 2.500 40 4 48 1 60 2 72 3 80 1.500 90 2.500 96 3 100 2 106 3 114 3 120 7 117 13 116 18 110 18 108 14 106 22 98 22 96 15 95 13 92 13 90 14 87 26 79 26 77 15 74 12 71 13 69 16 66 21 59 20 57 14 54 12 51 13 49 16 46 28 38 27 37 15 35 13 32 13 30 14 28 21 21 21 19 15 17 13 14 13 12 16 9 19 4 18 3 13Z';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="30" viewBox="0 0 120 30"><g transform="translate(0 2)">${path(d, shade)}</g>${path(d, fill)}${top}</svg>`;
}
/** Полоса из предметов (цветы, листья) без потёков. */
const row = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="30" viewBox="0 0 120 30">${body}</svg>`;

/** y провода гирлянды в точке x: дуги по 100 px. */
const sag = (x: number) => 10 + Math.sin(((x % 100) / 100) * Math.PI) * 15;
const swag = (color: string, w: number) => line(many(4, (i) => `M${i * 100} 10Q${i * 100 + 50} 40 ${i * 100 + 100} 10`), color, w);
const hang = (step: number, f: (i: number, x: number) => string) => many(Math.round(400 / step), (i) => { const x = i * step + step / 2; const slope = Math.cos(((x % 100) / 100) * Math.PI) * 22; return at(x, sag(x) + 1, 1, -slope * 0.3, f(i, x)); });

const pine = (x: number, y: number, s: number, dark = '#0f6b46') => at(x, y, s, 0, `<rect x="-4" y="-6" width="8" height="10" fill="#6b4226"/>${path('M0-78L-20-46H20Z', dark)}${path('M0-60L-27-24H27Z', dark)}${path('M0-42L-33-4H33Z', dark)}${path('M0-80L-12-60C-8-57-6-62-2-59 2-56 6-62 12-60Z', '#fff')}${path('M-19-36C-14-31-11-37-6-33-1-30 4-37 9-33 13-30 16-34 19-36L13-44-13-44Z', '#fff')}${path('M-25-14C-19-8-14-15-8-11-2-7 4-15 10-11 16-8 21-12 25-14L18-22-18-22Z', '#fff')}`);
const snowman = `<ellipse cy="2" rx="26" ry="5" fill="#000" opacity=".12"/>${circle(0, -18, 21, '#fff')}${path('M-20-12A21 21 0 0 0 20-12 24 24 0 0 1-20-12Z', '#cfe0fb')}${circle(0, -49, 15, '#fff')}${line('M-19-26L-36-38M-31-34L-33-42M19-26L36-36M31-33L37-28', '#6b4226', 3)}${circle(-5, -52, 2.1, '#1d2547')}${circle(5, -52, 2.1, '#1d2547')}${path('M0-49L14-45 0-44Z', '#ff8a2b')}${line('M-5-41Q0-37 6-41', '#1d2547', 1.8)}${circle(0, -24, 2.2, '#1d2547')}${circle(0, -15, 2.2, '#1d2547')}${path('M-15-39C-6-33 6-33 15-39L16-33C6-27-6-27-16-33Z', '#e0252f')}${path('M8-32L15-14 8-13 4-30Z', '#c01f2e')}<rect x="-18" y="-64" width="36" height="5" rx="2.500" fill="#1d2547"/><rect x="-12" y="-84" width="24" height="21" rx="3" fill="#1d2547"/><rect x="-12" y="-69" width="24" height="5" fill="#e0252f"/>`;
const tulip = (x: number, y: number, s: number, c: string, d: string) => at(x, y, s, (x * 7) % 11 - 5, `${line('M0 0V-34', '#2f8a3a', 3.4)}${path('M0-4C-14-10-14-22-12-28-6-22-1-14 0-4Z', '#37a045')}${path('M0-8C10-12 13-20 12-26 5-22 1-15 0-8Z', '#2f8a3a')}${path('M-11-52C-14-36-8-32 0-32 8-32 14-36 11-52L5-45 0-55-5-45Z', c)}${path('M0-55L-5-45C-6-38-3-33 0-32 3-33 6-38 5-45Z', d)}`);
const palm = `${path('M-4 0C-7-30-3-55 6-76L12-74C5-52 4-28 7 0Z', '#a8703a')}${line('M-4-14H5M-4-28H5M-2-42H6M2-56H9', '#7d4d22', 2)}${many(6, (i) => at(9, -76, 1, [-78, -48, -14, 24, 58, 92][i], path('M0 0C-6-14-5-34 4-46 9-32 9-14 0 0Z', i % 2 ? '#27a653' : '#1e8a43')))}${circle(5, -72, 4.5, '#6b3f1c')}${circle(12, -71, 4.5, '#7d4d22')}`;
const umbrella = `${line('M0 0L10-58', '#fff', 3.4)}${path('M-30-46C-24-76 34-86 48-60 40-64 34-61 30-56 24-62 14-60 8-52 1-58-8-56-12-48-18-52-25-50-30-46Z', '#ff5c5c')}${path('M9-77C-2-70-8-58-12-48-8-56 1-58 8-52 11-62 12-70 9-77Z', '#fff')}${path('M9-77C22-74 28-66 30-56 34-61 40-64 48-60 42-72 26-79 9-77Z', '#ffd021')}`;
const autumnTree = (x: number, y: number, s: number, a: string, b: string) => at(x, y, s, 0, `${path('M-5 0L-3-34H4L6 0Z', '#6b3f1c')}${line('M0-26L-12-42M1-30L12-44', '#6b3f1c', 3.4)}${circle(-15, -50, 18, b)}${circle(16, -50, 18, b)}${circle(0, -66, 22, a)}${circle(-10, -54, 13, a)}${circle(12, -56, 13, a)}`);
const deadTree = `${path('M-6 0C-3-26-4-40-2-58L4-58C3-40 5-24 9 0Z', '#170a2b')}${line('M0-50L-16-74M-9-64L-24-66M2-54L16-80M10-70L26-74M1-40L18-50M-1-34L-18-44', '#170a2b', 4)}`;
const tomb = '<path d="M-14 0V-24A14 14 0 0 1 14-24V0Z" fill="#8d86a8"/><path d="M8 0V-24A14 14 0 0 0 0-37 14 14 0 0 1 14-24V0Z" fill="#6f6890"/><path d="M-6-20H4M-1-26V-10" stroke="#4d466b" stroke-width="3" stroke-linecap="round"/>';
const rocket = `${path('M-9-6L-18 6-8 4ZM9-6L18 6 8 4Z', '#e0252f')}${path('M-6 4L0 22 6 4Z', '#ffb12e')}${path('M-3 4L0 14 3 4Z', '#fff2a6')}${path('M0-46C12-34 13-14 9 4H-9C-13-14-12-34 0-46Z', '#f3f6ff')}${path('M0-46C12-34 13-14 9 4H2C6-14 6-34 0-46Z', '#c5cdea')}${path('M0-46C5-41 8-36 10-30H-10C-8-36-5-41 0-46Z', '#e0252f')}${circle(0, -18, 5.5, '#1d2547')}${circle(0, -18, 3.8, '#5cc3ff')}`;
const cakeS = `<ellipse cy="1" rx="34" ry="5" fill="#fff"/><rect x="-28" y="-26" width="56" height="26" rx="5" fill="#ff8fc4"/><path d="M-28-24V-14C-24-6-20-14-15-13-10-12-9-5-4-6 1-7 1-14 6-13 11-12 12-5 17-7 22-9 24-14 28-13V-24Z" fill="#fff"/><rect x="-18" y="-44" width="36" height="20" rx="4" fill="#9d7bff"/><path d="M-18-42V-34C-14-28-11-35-7-34-3-33-2-28 2-29 6-30 7-35 11-34 15-33 16-36 18-35V-42Z" fill="#ffe25a"/>${many(3, (i) => at(-10 + i * 10, -44, 1, 0, `<rect x="-1.800" y="-13" width="3.600" height="13" rx="1.500" fill="${['#5cc3ff', '#fff', '#5cc3ff'][i]}"/>${path('M0-24C4-19 3-14 0-14-3-14-4-19 0-24Z', '#ffb12e')}`))}`;
const envelope = '<rect x="-20" y="-28" width="40" height="28" rx="4" fill="#fff"/><path d="M-19-26L0-10 19-26" fill="none" stroke="#ffb3c9" stroke-width="3" stroke-linejoin="round"/>';

const hill = (d: string, fill: string) => path(d, fill);
const bumps = (colors: string[], n: number, y: number, s: number, f: (c: string) => string) => many(n, (i) => at((i + 0.5) * (400 / n) + ((i * 13) % 9) - 4, y + ((i * 7) % 9), s, (i * 53) % 90 - 45, f(colors[i % colors.length])));

const santa = `${path('M8 38C8 14 26 2 44 6 54 9 58 20 55 30L47 28C48 22 46 18 42 18 48 26 50 32 51 38Z', '#e0252f')}${path('M42 18C48 26 50 32 51 38H40C41 30 38 22 30 16 36 14 40 15 42 18Z', '#b3122f')}<rect x="3" y="34" width="54" height="13" rx="6.500" fill="#fff"/><path d="M5 43C16 48 44 48 55 43 54 46 52 47 50 47H10C8 47 6 46 5 43Z" fill="#cfe0fb"/>${circle(52, 31, 7, '#fff')}`;
const witch = `<ellipse cx="30" cy="40" rx="29" ry="7" fill="#2a1250"/>${path('M12 39C18 26 24 12 40 2 38 8 41 12 44 14 42 24 45 32 48 39Z', '#3a1a6b')}${path('M13.500 36C22 40 38 40 47 36L45.500 29C38 32 24 32 17 29Z', '#ff8a2b')}<rect x="26" y="30" width="9" height="8" rx="1.500" fill="none" stroke="#ffd021" stroke-width="2.200"/>`;
const party = `${path('M30 2L50 46C38 50 22 50 10 46Z', '#5cc3ff')}${path('M25 13L36 15 38 20 22 20ZM18 28L43 30 46 37 14.500 36Z', '#ffd021')}${path('M10 46C22 50 38 50 50 46L48 42C38 45 22 45 12 42Z', '#ff5ca8')}${many(8, (i) => at(30, 4, 1, i * 45, '<rect x="-1.500" y="-8" width="3" height="8" rx="1.500" fill="#ff5ca8"/>'))}`;
const mini = (body: string) => `<g transform="translate(30 34)">${body}</g>`;

const CANDY = ['#ffd021', '#5cc3ff', '#ff5ca8', '#7ddc4c', '#ff8a2b'];
const LEAF: [string, string][] = [['#ff8a2b', '#a84a08'], ['#ffc02e', '#a86d00'], ['#e04a26', '#84210c'], ['#c98a1f', '#7a4e07']];
const leafAt = (i: number) => maple(...LEAF[i % 4]);
const PETALS = ['#ff8fc0', '#fff', '#ffc2dc', '#c3a0ff'];

export const SEASON_ART: Record<SeasonId, SeasonArt> = {
  newyear: {
    cap: strip('#fff', '#bcd4f7'),
    wheel: arcCap(-62, 64, '#fff', '#b4cdf3', { lift: 19, drip: 20 }) + arcCap(82, 104, '#fff', '#b4cdf3', { lift: 7, drip: 8, seed: 3 }) + arcCap(254, 279, '#fff', '#b4cdf3', { lift: 8, drip: 9, seed: 5 })
      + around(14, (i, d, x, y) => (d > 72 && d < 288 ? at(x, y, 0.62, d + 180, bulb(CANDY[i % 5])) : ''), 172)
      + `<path d="M58 352C84 330 118 352 150 344S216 356 244 344 300 334 318 352C330 366 300 378 186 378S46 366 58 352Z" fill="#b4cdf3" transform="translate(0 3)"/><path d="M58 350C84 328 118 350 150 342S216 354 244 342 300 332 318 350C330 364 300 376 186 376S46 364 58 350Z" fill="#fff"/>`,
    garland: swag('#0f6b46', 3) + many(40, (i) => { const x = i * 10 + 5; return at(x, sag(x), 1, i % 2 ? 40 : -40, line('M0 0V6', '#1e8a5b', 3)); }) + hang(33.333, (i) => bulb(CANDY[i % 5])),
    glow: hang(33.333, (i) => (i % 2 ? circle(0, 10, 15, CANDY[i % 5], 'opacity=".5"') : '')),
    scene: hill('M0 96C60 66 120 104 190 92S330 64 400 92V190H0Z', '#a9c8f5') + pine(38, 104, 0.92) + pine(76, 108, 0.62, '#12805a') + pine(366, 104, 0.8) + pine(330, 106, 0.55, '#12805a') + hill('M0 108C50 92 110 118 180 108S320 92 400 110V190H0Z', '#dce9ff') + at(292, 112, 0.72, 0, snowman) + at(118, 112, 0.62, -6, gift('#e0252f', '#ffd021')) + at(142, 116, 0.46, 6, gift('#1f8a5b', '#fff')) + hill('M0 118C70 104 130 126 210 116S340 108 400 118V190H0Z', '#fff'),
    hat: santa,
  },
  valentine: {
    cap: strip('#ffe3ec', '#ff9dbd', at(24, 9, 0.42, -12, heart('#ff4778')) + at(45, 8, 0.42, 10, heart('#d4245f')) + at(75, 8, 0.42, -8, heart('#ff4778')) + at(98, 9, 0.42, 12, heart('#d4245f'))),
    wheel: around(22, (i, d, x, y) => at(x, y, i % 2 ? 1 : 0.82, d, heart(i % 2 ? '#e8225c' : '#fff', i % 2 ? '#fff' : '#ff9dbd')), 174) + at(60, 336, 2.1, -18, heart('#ff4778')) + at(88, 356, 1.4, 12, heart('#fff', '#ff9dbd')) + at(312, 338, 2, 16, heart('#d4245f')) + at(286, 358, 1.3, -10, heart('#ffb3c9')),
    garland: swag('#fff', 1.8) + hang(33.333, (i) => at(0, 10, i % 3 ? 0.95 : 1.25, 0, heart(['#ff4778', '#fff', '#ffb3c9'][i % 3], i % 3 === 1 ? '#ff9dbd' : '#fff'))),
    glow: '',
    scene: at(46, 78, 1.05, -8, balloon('#ff4778')) + at(78, 92, 0.8, 8, balloon('#fff')) + at(352, 80, 1, 8, balloon('#c98bff')) + at(326, 96, 0.72, -8, balloon('#ffb3c9')) + hill('M0 116C60 84 110 112 170 106S320 82 400 112V190H0Z', '#ff9dbd') + at(292, 116, 0.95, 8, envelope + at(0, -14, 0.75, 0, heart('#ff4778'))) + at(112, 114, 0.7, -6, gift('#d4245f', '#fff')) + hill('M0 118C70 106 140 126 210 116S340 108 400 120V190H0Z', '#ffd6e2') + bumps(['#ff4778', '#fff', '#ff86a8', '#d4245f'], 13, 122, 0.85, (c) => heart(c)),
    hat: mini(at(-11, 0, 1.15, -18, heart('#ff4778')) + at(10, -4, 1.5, 12, heart('#e8225c'))),
  },
  march8: {
    cap: row(line('M4 14C20 8 40 16 60 12S100 9 116 14', '#2f8a3a', 5) + many(6, (i) => at(13 + i * 19, 13, 0.55, i % 2 ? 60 : -60, leafS('#4fb85a', '#2f8a3a'))) + at(10, 13, 0.85, 0, flower('#ff8fc0')) + at(45, 11, 0.8, 20, flower('#fff')) + at(60, 14, 0.62, 0, flower('#c3a0ff')) + at(76, 11, 0.8, 40, flower('#ffc2dc')) + at(110, 13, 0.85, 10, flower('#ff8fc0'))),
    wheel: around(36, (i, d, x, y) => at(x, y, 0.95, d + (i % 2 ? 58 : 122), leafS(i % 2 ? '#4fb85a' : '#37a045', '#23803f')), 175) + around(18, (i, d, x, y) => at(x, y, i % 2 ? 1 : 1.3, d * 3, flower(PETALS[i % 4])), 176) + at(56, 340, 1.9, 0, flower('#ff8fc0')) + at(88, 358, 1.4, 20, flower('#fff')) + at(316, 340, 1.9, 0, flower('#c3a0ff')) + at(288, 358, 1.4, 10, flower('#ffc2dc')),
    garland: swag('#37a045', 3.4) + hang(16.666, (i) => at(0, 2, 0.6, i % 2 ? 130 : -130, leafS('#4fb85a', '#2f8a3a'))) + hang(33.333, (i) => at(0, 3, 1, i * 30, flower(PETALS[i % 4]))),
    glow: '',
    scene: hill('M0 104C60 82 130 108 200 98S340 84 400 102V190H0Z', '#58b862') + [[18, 118, 1, 0], [42, 112, 1.2, 1], [66, 120, 0.95, 2], [90, 118, 0.75, 0], [312, 118, 0.8, 1], [336, 114, 1.05, 2], [360, 112, 1.25, 0], [384, 120, 1, 1]].map(([x, y, s, c]) => tulip(x, y, s, ['#ff5c8f', '#ffd021', '#a06bff'][c], ['#ff86ad', '#ffe58a', '#c3a0ff'][c])).join('') + hill('M0 116C70 106 140 124 210 114S340 108 400 118V190H0Z', '#37a045') + bumps(PETALS, 14, 122, 0.8, (c) => flower(c)),
    hat: mini(at(-15, 4, 1, 0, flower('#fff')) + at(15, 4, 1, 0, flower('#c3a0ff')) + at(0, -2, 1.5, 0, flower('#ff8fc0'))),
  },
  summer: {
    cap: strip('#fff', '#8fe3ff'),
    wheel: many(4, (i) => { const d = 45 + i * 90; const [x, y] = rim(d, 175); return at(x, y, 1, d, '<rect x="-7" y="-15" width="14" height="30" rx="5" fill="#fff"/><rect x="-7" y="6" width="14" height="9" rx="4" fill="#c9d6ea"/>'); }) + many(4, (i) => { const [ax, ay] = rim(i * 90 + 53, 187), [bx, by] = rim(i * 90 + 127, 187); return line(`M${N(ax)} ${N(ay)}A162 162 0 0 1 ${N(bx)} ${N(by)}`, '#e8c48a', 4); }) + `<path d="M40 362C44 340 72 334 92 348S136 362 158 348 206 336 226 348 272 362 294 348 330 338 334 362C330 378 280 380 187 380S44 378 40 362Z" fill="#8fe3ff"/><path d="M40 366C46 350 74 344 92 356S136 368 158 356 206 344 226 356 272 368 294 356 328 348 334 366C328 382 280 384 187 384S46 382 40 366Z" fill="#fff"/>`,
    garland: swag('#fff', 2) + hang(25, (i) => path('M-10 0H10L0 21Z', ['#ff5c5c', '#ffd021', '#fff', '#27c4a0'][i % 4], 'stroke-linejoin="round"')),
    glow: '',
    scene: hill('M0 84C30 74 50 92 80 84S130 74 160 84 210 92 240 84 290 74 320 84 370 92 400 84V190H0Z', '#1fb0dc') + hill('M0 96C30 86 50 104 80 96S130 86 160 96 210 104 240 96 290 86 320 96 370 104 400 96V190H0Z', '#7fe0f7') + hill('M0 116C60 98 130 116 200 110S340 96 400 114V190H0Z', '#ffe0a0') + at(356, 116, 0.8, 0, palm) + at(46, 118, 0.8, -4, umbrella) + at(108, 114, 0.9, 0, circle(0, 0, 13, '#fff') + path('M0-13A13 13 0 0 1 11-6L0 0Z', '#ff5c5c') + path('M11 6A13 13 0 0 1 0 13L0 0Z', '#5cc3ff') + path('M-11 6A13 13 0 0 1-11-6L0 0Z', '#ffd021')) + hill('M0 122C80 112 150 128 220 120S350 114 400 124V190H0Z', '#ffd07a') + at(292, 122, 0.9, 12, starS('#ff8a5c')),
    hat: '<path d="M2 30H58" stroke="#1d2547" stroke-width="4"/><path d="M4 28H27V36C27 46 7 46 4 36ZM33 28H56V36C53 46 33 46 33 36Z" fill="#1d2547"/><path d="M9 31L15 31 11 39ZM38 31L44 31 40 39Z" fill="#fff" opacity=".45"/>',
  },
  autumn: {
    cap: row([[8, 14, -20], [24, 12, 35], [38, 14, -50], [54, 12, 10], [68, 14, 60], [82, 12, -25], [97, 14, 40], [112, 13, -10]].map(([x, y, r], i) => at(x, y, 0.86, r, leafAt(i))).join('')),
    wheel: around(30, (i, d, x, y) => at(x, y, i % 3 ? 1.05 : 1.35, d + ((i * 47) % 90) - 45, leafAt(i)), 176) + [[44, 334, 1.9, -20], [72, 352, 2.2, 30], [104, 364, 1.6, -60], [328, 334, 1.9, 40], [300, 352, 2.2, -15], [268, 364, 1.6, 70]].map(([x, y, s, r], i) => at(x, y, s, r, leafAt(i))).join(''),
    garland: swag('#7a4e07', 2.4) + hang(20, (i) => at(0, 7, i % 2 ? 0.85 : 1.05, 180 + ((i * 37) % 50) - 25, leafAt(i))),
    glow: '',
    scene: autumnTree(36, 112, 0.8, '#ff9d2e', '#e0701a') + autumnTree(92, 114, 0.72, '#ffc02e', '#d99a10') + autumnTree(366, 112, 0.78, '#f0603a', '#c23a1c') + autumnTree(314, 114, 0.68, '#ff9d2e', '#e0701a') + hill('M0 108C60 94 130 114 200 106S340 94 400 108V190H0Z', '#c2701c') + at(268, 112, 0.8, 0, pumpkin.replace(/<path d="M-10-1L[^>]+>/, '')) + hill('M0 118C80 108 150 124 220 116S350 110 400 120V190H0Z', '#a3540f') + many(20, (i) => at(i * 20 + 10, 122 + ((i * 7) % 11), 0.95, (i * 61) % 180, leafAt(i))),
    hat: mini(at(-13, 3, 1.05, -35, leafAt(1)) + at(13, 3, 1.05, 35, leafAt(0)) + at(0, -3, 1.35, 0, leafAt(2))),
  },
  halloween: {
    cap: strip('#8be04e', '#3f8f1c', circle(46, 9, 2.2, '#c9ff9a') + circle(74, 8, 1.6, '#c9ff9a') + circle(20, 9, 1.8, '#c9ff9a')),
    wheel: around(16, (_, d, x, y) => at(x, y, 1, d, circle(0, 0, 5.5, '#ffb12e') + circle(-1.5, -1.5, 1.8, '#fff2a6')), 175) + arcCap(-50, 52, '#8be04e', '#3f8f1c', { lift: 13, drip: 26, seed: 2 }) + [[-30, 0], [26, 3], [8, 5]].map(([d]) => { const [x, y] = rim(d, 180); return circle(x, y, 2.6, '#c9ff9a'); }).join('') + at(56, 340, 1.75, -8, pumpkin) + at(100, 358, 1.05, 6, pumpkin) + at(318, 342, 1.6, 8, pumpkin) + at(352, 70, 1.3, 14, bat) + at(18, 96, 1.05, -14, bat),
    garland: line(many(5, (i) => `M0 0L${[70, 62, 46, 26, 6][i]} ${[4, 24, 42, 54, 60][i]}`) + 'M20 1Q18 14 2 18M38 2Q34 27 4 34M56 3Q48 40 5 50', 'rgba(255,255,255,.8)', 1.4) + line(many(5, (i) => `M400 0L${400 - [70, 62, 46, 26, 6][i]} ${[4, 24, 42, 54, 60][i]}`) + 'M380 1Q382 14 398 18M362 2Q366 27 396 34M344 3Q352 40 395 50', 'rgba(255,255,255,.8)', 1.4) + line('M120 0V34M276 0V22', 'rgba(255,255,255,.7)', 1.3) + at(120, 40, 1, 0, line('M-4-2L-11-7M-5 1L-12 1M-4 3L-10 8M4-2L11-7M5 1L12 1M4 3L10 8', '#1c0d33', 1.8) + circle(0, 1, 6, '#1c0d33') + circle(-2, 2, 1.2, '#ff5c5c') + circle(2, 2, 1.2, '#ff5c5c')) + at(276, 27, 0.75, 0, bat) + at(170, 16, 0.9, -8, bat) + at(228, 26, 0.7, 10, bat),
    glow: '',
    scene: hill('M0 104C60 82 130 106 200 98S340 80 400 102V190H0Z', '#3a1a6b') + at(44, 112, 1, 0, deadTree) + at(94, 112, 0.85, -6, tomb) + at(312, 112, 0.95, 5, tomb) + at(360, 108, 1.15, 0, pumpkin) + at(330, 118, 0.7, 6, pumpkin) + hill('M0 118C80 108 150 126 220 116S350 110 400 120V190H0Z', '#241044') + at(120, 120, 0.66, 0, pumpkin),
    hat: witch,
  },
  birthday: {
    cap: strip('#fff', '#ffb3dc', many(12, (i) => at(12 + i * 9, 6 + ((i * 5) % 6), 1, i * 50, `<rect x="-3" y="-1.100" width="6" height="2.200" rx="1.100" fill="${CANDY[i % 5]}"/>`))),
    wheel: arcCap(-74, 76, '#fff', '#ffb3dc', { lift: 14, drip: 20, seed: 4 }) + many(24, (i) => { const [x, y] = rim(-66 + i * 5.8, 176 + ((i * 5) % 9)); return at(x, y, 1, i * 50, `<rect x="-4" y="-1.500" width="8" height="3" rx="1.500" fill="${CANDY[i % 5]}"/>`); }) + [-34, -20, 20, 34].map((d, i) => { const [x, y] = rim(d, 188); return at(x, y, 1, d, `<rect x="-3.500" y="-26" width="7" height="27" rx="2.500" fill="${['#5cc3ff', '#ff5ca8', '#7ddc4c', '#ffd021'][i]}"/><path d="M-3.500-18L3.500-22V-18L-3.500-14ZM-3.500-9L3.500-13V-9L-3.500-5Z" fill="#fff" opacity=".75"/>${path('M0-44C6-36 5-29 0-29-5-29-6-36 0-44Z', '#ffb12e')}${path('M0-38C3-34 2.500-30.500 0-30.500-2.500-30.500-3-34 0-38Z', '#fff2a6')}`); }).join('') + at(50, 338, 1.25, -8, gift('#5cc3ff', '#fff')) + at(320, 340, 1.25, 8, gift('#ffd021', '#ff5ca8')),
    garland: swag('#fff', 2) + hang(25, (i) => path('M-10 0H10L0 21Z', CANDY[i % 5]) + circle(0, 6, 2.4, '#fff', 'opacity=".8"')),
    glow: '',
    scene: at(34, 66, 1.15, -8, balloon('#5cc3ff')) + at(64, 80, 0.95, 6, balloon('#ffd021')) + at(18, 92, 0.8, -4, balloon('#ff5ca8')) + at(362, 66, 1.15, 8, balloon('#7ddc4c')) + at(334, 82, 0.9, -6, balloon('#ff8a2b')) + at(388, 92, 0.8, 6, balloon('#9d7bff')) + hill('M0 116C60 100 130 118 200 110S340 98 400 114V190H0Z', '#ff9ed0') + at(284, 118, 0.95, 0, cakeS) + at(104, 114, 0.9, -5, gift('#7b6cff', '#ffd021')) + at(134, 118, 0.62, 7, gift('#ff5c5c', '#fff')) + hill('M0 120C80 112 150 126 220 118S350 114 400 122V190H0Z', '#ffd3ea') + many(26, (i) => at(i * 15.4 + 6, 126 + ((i * 11) % 14), 1.3, i * 50, `<rect x="-4" y="-1.600" width="8" height="3.200" rx="1.600" fill="${CANDY[i % 5]}"/>`)),
    hat: party,
  },
  space: {
    cap: strip('#d9dcf2', '#8d92c4', circle(24, 9, 3, '#b4b8dc') + circle(52, 8, 2.2, '#b4b8dc') + circle(74, 9, 3, '#b4b8dc') + circle(98, 8, 2, '#b4b8dc')),
    wheel: around(20, (i, d, x, y) => at(x, y, 1, d, circle(0, 0, 8, ['#5cf2ff', '#ff7af0'][i % 2], 'opacity=".35"') + circle(0, 0, 4.4, ['#5cf2ff', '#ff7af0'][i % 2]) + circle(-1.2, -1.2, 1.4, '#fff')), 175) + `<ellipse cx="186" cy="186" rx="214" ry="62" fill="none" stroke="#c98bff" stroke-width="7" opacity=".9" transform="rotate(-20 186 186)" pathLength="100" stroke-dasharray="0 1.500 11 24 11 52.500"/><ellipse cx="186" cy="186" rx="204" ry="56" fill="none" stroke="#5cf2ff" stroke-width="2.500" opacity=".9" transform="rotate(-20 186 186)" pathLength="100" stroke-dasharray="0 1.500 9 28 9 52.500"/>` + at(36, 330, 1.7, 0, planet('#ff9d57', '#ffc08a', '#ffe9a3')) + at(330, 330, 1.35, 22, rocket) + at(330, 40, 1.05, 0, planet('#5cc3ff', '#9fe0ff', '#fff')) + at(48, 48, 1, 0, starS('#ffe25a')),
    garland: line('M30 0V20M80 0V34M140 0V16M200 0V38M255 0V20M315 0V32M370 0V18', 'rgba(255,255,255,.55)', 1.4) + at(30, 28, 0.85, 8, starS('#ffe25a')) + at(80, 44, 0.62, 0, planet('#ff7af0', '#ffb0f7', '#fff')) + at(140, 24, 0.7, -10, starS('#fff')) + at(200, 47, 0.9, 5, starS('#ffe25a')) + at(255, 30, 0.6, 0, planet('#5cc3ff', '#9fe0ff', '#ffe25a')) + at(315, 40, 0.75, 12, starS('#fff')) + at(370, 26, 0.85, -8, starS('#ffe25a')),
    glow: many(16, (i) => circle((i * 61) % 400, 6 + ((i * 23) % 54), 1.6, '#fff')),
    scene: at(346, 72, 0.95, 0, planet('#ff9d57', '#ffc08a', '#ffe9a3')) + hill('M0 104C60 84 130 106 200 98S340 82 400 102V190H0Z', '#8d92c4') + at(56, 98, 1.05, 10, rocket) + line('M116 112V66', '#fff', 3) + path('M117 66H146L139 75 146 84H117Z', '#ff5c5c') + `<ellipse cx="290" cy="112" rx="26" ry="6" fill="#6f74a8"/><ellipse cx="180" cy="110" rx="16" ry="4" fill="#6f74a8"/>` + hill('M0 116C80 108 150 124 220 114S350 108 400 118V190H0Z', '#d9dcf2') + '<ellipse cx="60" cy="130" rx="22" ry="5" fill="#b4b8dc"/><ellipse cx="250" cy="126" rx="30" ry="6" fill="#b4b8dc"/><ellipse cx="350" cy="134" rx="18" ry="4" fill="#b4b8dc"/><ellipse cx="150" cy="140" rx="24" ry="5" fill="#b4b8dc"/>',
    hat: '<path d="M30 40V16M16 42L8 24M44 42L52 24" stroke="#5cf2ff" stroke-width="3.500" stroke-linecap="round"/><circle cx="30" cy="12" r="6" fill="#ff7af0"/><circle cx="7" cy="21" r="5" fill="#ffe25a"/><circle cx="53" cy="21" r="5" fill="#ffe25a"/>',
  },
};

export const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
export const tileSvg = (body: string, w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
