/**
 * Генераторы капчи. Возвращают публичную часть (что показать) и правильный
 * ответ (хранится только как HMAC). Картинки — SVG; для бота конвертируются в PNG.
 */
import svgCaptcha from 'svg-captcha';
import { secureInt, secureShuffle, randomToken } from '../common/crypto';

export interface GeneratedCaptcha {
  answer: string;
  image?: string; // svg
  question?: string;
  options?: { id: string; image: string; label: string }[];
  buttons?: { id: string; label: string }[];
}

const NOISE_COLORS = ['#FFD700', '#F5C518', '#7FB3FF', '#FFB347', '#E6E9EE'];

/** Буквы и цифры без похожих символов (0/O, 1/l/I). */
const CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function imageText(length: number): GeneratedCaptcha {
  const c = svgCaptcha.create({
    size: Math.min(6, Math.max(4, length)),
    charPreset: CHARSET,
    noise: 3,
    color: true,
    background: '#12171E',
    width: 220,
    height: 80,
    fontSize: 64,
  });
  return { answer: c.text.toUpperCase(), image: c.data, question: 'Введите символы с картинки' };
}

export function mathExpr(): GeneratedCaptcha {
  const c = svgCaptcha.createMathExpr({
    mathMin: 2,
    mathMax: 19,
    mathOperator: '+-',
    noise: 2,
    color: true,
    background: '#12171E',
    width: 220,
    height: 80,
    fontSize: 64,
  });
  return { answer: c.text, image: c.data, question: 'Решите пример' };
}

/** Линейные рисунки предметов (одна толщина линии). */
const OBJECTS: Record<string, { label: string; path: string }> = {
  key: { label: 'ключ', path: 'M20 32a8 8 0 1 1 16 0a8 8 0 1 1-16 0zM36 32h20M50 32v8M44 32v6' },
  bell: { label: 'колокольчик', path: 'M32 12c-9 0-14 7-14 16v10l-5 6h38l-5-6V28c0-9-5-16-14-16zM27 48a5 5 0 0 0 10 0' },
  cup: { label: 'чашка', path: 'M14 22h30v14a15 15 0 0 1-30 0zM44 26h4a6 6 0 0 1 0 12h-5M10 54h40' },
  leaf: { label: 'лист', path: 'M14 50C14 26 30 14 52 12c-2 22-14 38-38 38zM14 50L36 28' },
  star: { label: 'звезда', path: 'M32 10l6 14 15 1-11 10 4 15-14-8-14 8 4-15-11-10 15-1z' },
  moon: { label: 'луна', path: 'M42 12a20 20 0 1 0 10 34A16 16 0 1 1 42 12z' },
  house: { label: 'дом', path: 'M12 30L32 12l20 18M18 26v24h28V26M28 50V38h8v12' },
  umbrella: { label: 'зонт', path: 'M10 32a22 22 0 0 1 44 0zM32 32v16a5 5 0 0 1-10 0M32 10v2' },
  fish: { label: 'рыба', path: 'M10 32c8-12 26-14 36 0c-10 14-28 12-36 0zM46 32l10-8v16zM20 30v.5' },
  clock: { label: 'часы', path: 'M32 12a20 20 0 1 1 0 40a20 20 0 1 1 0-40zM32 20v12l8 5' },
};

function drawObject(path: string): string {
  // Случайные поворот, масштаб и цвет — одинаковые SVG не повторяются между вызовами.
  const rot = secureInt(-25, 26);
  const scale = (secureInt(85, 111) / 100).toFixed(2);
  const color = NOISE_COLORS[secureInt(0, NOISE_COLORS.length)];
  const noise = Array.from({ length: 3 }, () => {
    const x1 = secureInt(0, 64), y1 = secureInt(0, 64), x2 = secureInt(0, 64), y2 = secureInt(0, 64);
    return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#2C333D" stroke-width="1.5"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="96" height="96"><rect width="64" height="64" rx="12" fill="#12171E"/>${noise}<g transform="rotate(${rot} 32 32) translate(32 32) scale(${scale}) translate(-32 -32)"><path d="${path}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;
}

export function pickObject(): GeneratedCaptcha {
  const keys = secureShuffle(Object.keys(OBJECTS)).slice(0, 6);
  const target = keys[secureInt(0, keys.length)];
  const options = keys.map((k) => ({ id: randomToken(6), key: k }));
  const answer = options.find((o) => o.key === target)!.id;
  return {
    answer,
    question: `Выберите: ${OBJECTS[target].label}`,
    options: options.map((o) => ({ id: o.id, image: drawObject(OBJECTS[o.key].path), label: '' })),
  };
}

export function buttonOrder(): GeneratedCaptcha {
  // Порядок показываем зашумлённой картинкой, а не текстом — его нельзя прочитать из DOM.
  // svg-captcha генерирует случайный текст; берём первый, где цифры 1–4 не повторяются
  // (вероятность ≈ 9% на попытку, 200 попыток — заведомо достаточно).
  let img = svgCaptcha.create({ size: 4, charPreset: '1234', noise: 2, color: true, background: '#12171E', width: 200, height: 70, fontSize: 56 });
  for (let i = 0; i < 200 && new Set(img.text).size !== 4; i++) {
    img = svgCaptcha.create({ size: 4, charPreset: '1234', noise: 2, color: true, background: '#12171E', width: 200, height: 70, fontSize: 56 });
  }
  if (new Set(img.text).size !== 4) return imageText(5);
  const digits = img.text.split('');
  const buttons = secureShuffle(['1', '2', '3', '4']).map((label) => ({ id: randomToken(5), label }));
  const idByLabel = new Map(buttons.map((b) => [b.label, b.id]));
  return {
    answer: digits.map((d) => idByLabel.get(d)!).join(','),
    image: img.data,
    question: 'Нажмите кнопки в порядке с картинки',
    buttons,
  };
}

let resvg: typeof import('@resvg/resvg-js') | null | undefined;

/** SVG → PNG для отправки в бот (Telegram не принимает SVG как фото). */
export async function svgToPng(svg: string, width = 440): Promise<Buffer | null> {
  if (resvg === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      resvg = require('@resvg/resvg-js');
    } catch {
      resvg = null;
    }
  }
  if (!resvg) return null;
  // В отдельном потоке: под наплывом /start отрисовка не останавливает остальных игроков.
  // Символы svg-captcha — контуры, системные шрифты не нужны, а их загрузка дороже самой отрисовки.
  return (await resvg.renderAsync(svg, { fitTo: { mode: 'width', value: width }, background: '#12171E', font: { loadSystemFonts: false } })).asPng();
}
