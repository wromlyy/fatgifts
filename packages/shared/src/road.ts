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

export interface RoadGame {
  id: string;
  level: RoadLevel;
  amount: number;
  fee: number;
  /** Сколько полос пройдено. */
  steps: number;
  status: 'ACTIVE' | 'WON' | 'LOST';
  payout: number;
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
  game: RoadGame | null;
  history: { id: string; level: RoadLevel; amount: number; mult: number; payout: number }[];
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
