/**
 * Фоновые «разбросанные» премиум-эмодзи Telegram (custom emoji).
 * Картинку эмодзи сервер получает через Bot API (getCustomEmojiStickers → getFile)
 * и отдаёт по /api/decor/emoji/:id; клиент только раскладывает копии по фону.
 */

export interface DecorDto {
  enabled: boolean;
  count: number;
  opacity: number;
  items: { id: string; url: string }[];
}

export interface DecorSpot {
  /** Позиция центра в % от ширины/высоты слоя. */
  x: number;
  y: number;
  /** Размер в px. */
  size: number;
  /** Поворот в градусах. */
  rotate: number;
  /** Множитель прозрачности 0.55–1 (глубина). */
  depth: number;
  /** Какой из эмодзи (индекс в items). */
  pick: number;
}

/** Детерминированный ГПСЧ (mulberry32): одинаковая раскладка на всех экранах и перезагрузках. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Раскладка «джиттер-сетка»: равномерно по экрану, без кучкования и без наложений.
 * Центральная полоса (где колесо и кнопки) получает меньше и мельче эмодзи.
 */
export function decorLayout(count: number, variants: number, seed = 20250101): DecorSpot[] {
  const n = Math.max(0, Math.min(40, Math.floor(count)));
  if (!n) return [];
  const r = rng(seed);
  const cols = n <= 8 ? 2 : n <= 18 ? 3 : 4;
  const rows = Math.ceil(n / cols);
  const spots: DecorSpot[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const row = Math.floor(i / cols);
    // Смещение каждого второго ряда — «кирпичная» укладка выглядит естественнее.
    const offset = row % 2 ? 0.5 : 0;
    const x = ((c + 0.5 + offset + (r() - 0.5) * 0.7) / cols) * 100;
    const y = ((row + 0.5 + (r() - 0.5) * 0.6) / rows) * 100;
    const nearCenter = Math.abs(x - 50) < 22 && y > 18 && y < 72;
    spots.push({
      x: Math.max(4, Math.min(96, x)),
      y: Math.max(3, Math.min(97, y)),
      size: Math.round((nearCenter ? 22 : 30) + r() * (nearCenter ? 10 : 26)),
      rotate: Math.round((r() - 0.5) * 50),
      depth: Math.round((0.55 + r() * 0.45) * 100) / 100,
      pick: variants > 1 ? Math.floor(r() * variants) : 0,
    });
  }
  return spots;
}

/** ID премиум-эмодзи 🎁 по умолчанию. */
export const DEFAULT_DECOR_EMOJI_ID = '5400365459923049246';
