/**
 * «Дорога»: игрок переходит полосы одну за другой и может забрать выигрыш
 * после любой. Каждая полоса открывает одну из 25 клеток, в `cars` из них машина.
 */
export const ROAD_CELLS = 25;
export const ROAD_LEVELS = {
  EASY: { title: 'Лёгкая', cars: 2, lanes: 14 },
  MEDIUM: { title: 'Средняя', cars: 4, lanes: 12 },
  HARD: { title: 'Тяжёлая', cars: 6, lanes: 10 },
  HARDCORE: { title: 'Хардкор', cars: 10, lanes: 8 },
} as const;
export type RoadLevel = keyof typeof ROAD_LEVELS;
export const ROAD_LEVEL_IDS = Object.keys(ROAD_LEVELS) as RoadLevel[];

/** Подарок в игре: value — его цена в звёздах, как в инвентаре. */
export interface RoadGift {
  id: string;
  name: string;
  imageUrl: string;
  value: number;
}

export interface RoadGame {
  id: string;
  level: RoadLevel;
  amount: number;
  fee: number;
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
  /** SHA-256 от seed: известен с начала партии. */
  hash: string;
  /** Открываются только после конца партии. crash = null — машин на пути не было. */
  seed?: string;
  crash?: number | null;
}
export interface RoadState {
  enabled: boolean;
  fee: number;
  minBet: number;
  maxBet: number;
  coins: number;
  /** Подарки, которые сейчас можно выиграть. */
  gifts: RoadGift[];
  game: RoadGame | null;
  history: { id: string; level: RoadLevel; amount: number; mult: number; payout: number; gift?: string }[];
}

/** Вероятность машины на полосе step (с единицы), если предыдущие пройдены. */
export function roadRisk(level: RoadLevel, step: number) {
  return ROAD_LEVELS[level].cars / (ROAD_CELLS - step + 1);
}

/** Множитель после steps полос в сотых долях (145 = ×1,45), округление вниз. */
export function roadMult(level: RoadLevel, steps: number, fee: number) {
  let value = 100 - fee;
  for (let step = 1; step <= steps; step++) value /= 1 - roadRisk(level, step);
  return Math.floor(value + 1e-9);
}

export function roadPayout(amount: number, mult: number) {
  return Math.floor((amount * mult) / 100);
}

/**
 * Подарок на каждой полосе: самый дорогой из тех, что не дороже выигрыша;
 * остаток доплачивается звёздами. Равные по цене чередуются по полосам.
 */
export function roadPrizes(level: RoadLevel, amount: number, fee: number, gifts: RoadGift[]): (RoadGift | null)[] {
  return Array.from({ length: ROAD_LEVELS[level].lanes }, (_, i) => {
    const payout = roadPayout(amount, roadMult(level, i + 1, fee));
    const value = Math.max(0, ...gifts.filter((g) => g.value <= payout).map((g) => g.value));
    const same = gifts.filter((g) => g.value === value);
    return same.length ? same[i % same.length] : null;
  });
}
