/**
 * «Дорога»: игрок переходит полосы одну за другой и может забрать выигрыш
 * после любой. Шанс наезда и множитель каждой полосы независимо задаёт
 * админка (settings.road.levels); игроку отправляются только множители.
 */
export const ROAD_CELLS = 25;
export const ROAD_LEVELS = {
  EASY: { title: 'Лёгкая', lanes: 14 },
  MEDIUM: { title: 'Средняя', lanes: 12 },
  HARD: { title: 'Тяжёлая', lanes: 10 },
  HARDCORE: { title: 'Хардкор', lanes: 8 },
} as const;
export type RoadLevel = keyof typeof ROAD_LEVELS;
export const ROAD_LEVEL_IDS = Object.keys(ROAD_LEVELS) as RoadLevel[];

/** Подарок в игре: value — его цена в звёздах, как в инвентаре. */
export interface RoadGift {
  id: string;
  name: string;
  imageUrl: string;
  value: number;
  /** По нему Mini App выбирает цвет карточки. */
  slug?: string;
}

export interface RoadGame {
  id: string;
  level: RoadLevel;
  amount: number;
  /** Множители полос, сотые доли; не меняются до конца партии. */
  mults: number[];
  /** Сколько полос пройдено. */
  steps: number;
  status: 'ACTIVE' | 'WON' | 'LOST';
  /** Общая цена выигрыша в звёздах: подарок + доплата. */
  payout: number;
  /** Чем поставили, если это был подарок из инвентаря. */
  stake?: RoadGift;
  /** Подарок на каждой полосе (null — там только звёзды); фиксируется при старте. */
  prizes: (RoadGift | null)[];
  /** Что выдано: подарок в инвентарь и звёзды на баланс. */
  won?: { gift: RoadGift | null; coins: number };
  /** SHA-256 от строки `полоса:seed` (0 — машин нет): известен с начала партии. */
  hash: string;
  /** Открываются только после конца партии. crash = null — машин на пути не было. */
  seed?: string;
  crash?: number | null;
}
export interface RoadState {
  enabled: boolean;
  mults: Record<RoadLevel, number[]>;
  minBet: number;
  maxBet: number;
  coins: number;
  /** Подарки, которые сейчас можно выиграть. */
  gifts: RoadGift[];
  game: RoadGame | null;
  history: { id: string; level: RoadLevel; amount: number; mult: number; payout: number; gift?: string }[];
}

/** Настройка уровня по полосам: шанс, что собьёт на этом прыжке (%), и множитель в сотых долях. */
export interface RoadTable {
  hits: number[];
  mults: number[];
}

/**
 * Заготовка таблицы: hit — шанс наезда на первой полосе, дальше он понемногу растёт
 * (пройденные полосы «вынимают» безопасные клетки из 25), fee — доля сервиса, %.
 * До ×2 множитель растёт медленнее риска: доля сервиса плавно доходит до fee,
 * а начиная с ×2 возврат игроку одинаков на любой полосе.
 */
export function roadTable(level: RoadLevel, hit: number, fee: number): RoadTable {
  const hits = Array.from({ length: ROAD_LEVELS[level].lanes }, (_, i) => Math.round((ROAD_CELLS * hit * 100) / (ROAD_CELLS - i)) / 100);
  const back = 1 - fee / 100;
  const atX2 = back / 2; // какая доля партий доходит до ×2
  const power = Math.log(2) / -Math.log(atX2);
  let survive = 1;
  return {
    hits,
    mults: hits.map((h) => {
      survive *= 1 - h / 100;
      return Math.max(100, Math.floor(100 * (survive > atX2 ? survive ** -power : back / survive) + 1e-9));
    }),
  };
}

/** Сколько в среднем возвращается игроку, если всегда забирать на этой полосе (0.95 = 95%). */
export function roadReturns({ hits, mults }: RoadTable): number[] {
  let survive = 1;
  return mults.map((mult, i) => (survive *= 1 - hits[i] / 100) * (mult / 100));
}

export function roadPayout(amount: number, mult: number) {
  return Math.floor((amount * mult) / 100);
}

/**
 * Подарок на каждой полосе: самый дорогой из тех, что не дороже выигрыша;
 * остаток доплачивается звёздами. Равные по цене чередуются по полосам.
 */
export function roadPrizes(amount: number, mults: number[], gifts: RoadGift[]): (RoadGift | null)[] {
  return mults.map((mult, i) => {
    const payout = roadPayout(amount, mult);
    const value = Math.max(0, ...gifts.filter((g) => g.value <= payout).map((g) => g.value));
    const same = gifts.filter((g) => g.value === value);
    return same.length ? same[i % same.length] : null;
  });
}

/** Наибольший выигрыш, который разрешено настроить: защита от переполнения и опечаток. */
export const ROAD_MAX_WIN = 10_000_000;
/** Выше — приз полосы стал бы почти недостижимой обманкой. */
export const ROAD_MAX_HIT = 95;

/** Проверка таблицы уровня: текст ошибки или null. Одна и та же для сервера и формы в админке. */
export function roadTableError(level: RoadLevel, table: RoadTable | undefined, maxBet: number): string | null {
  const { title, lanes } = ROAD_LEVELS[level];
  const { hits, mults } = table ?? {};
  if (!Array.isArray(hits) || !Array.isArray(mults) || hits.length !== lanes || mults.length !== lanes) return `${title}: нужны шанс и множитель для всех полос (${lanes})`;
  for (let i = 0; i < lanes; i++) {
    const at = `${title}, полоса ${i + 1}`;
    if (typeof hits[i] !== 'number' || !(hits[i] >= 0 && hits[i] <= ROAD_MAX_HIT)) return `${at}: шанс наезда от 0 до ${ROAD_MAX_HIT}%`;
    if (!Number.isInteger(mults[i]) || mults[i] < 100) return `${at}: множитель не меньше ×1`;
    if (i && mults[i] < mults[i - 1]) return `${at}: множитель не может быть меньше, чем на предыдущей полосе`;
  }
  const top = roadPayout(maxBet, mults[lanes - 1]);
  return top > ROAD_MAX_WIN ? `${title}: выигрыш может дойти до ${top.toLocaleString('ru-RU')} ★. Уменьшите множитель или максимальную ставку` : null;
}
