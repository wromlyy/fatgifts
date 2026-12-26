/**
 * «Дорога»: игрок переходит полосы одну за другой и может забрать выигрыш
 * после любой. Шансы задаёт админка (settings.road), игроку они не отправляются:
 * он видит готовые множители, посчитанные из этих же шансов.
 */
export const ROAD_CELLS = 25;
export const ROAD_LEVELS = {
  EASY: { title: 'Лёгкая', lanes: 14, pass: 'passEasy' },
  MEDIUM: { title: 'Средняя', lanes: 12, pass: 'passMedium' },
  HARD: { title: 'Тяжёлая', lanes: 10, pass: 'passHard' },
  HARDCORE: { title: 'Хардкор', lanes: 8, pass: 'passHardcore' },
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
  fee: number;
  mults: Record<RoadLevel, number[]>;
  minBet: number;
  maxBet: number;
  coins: number;
  /** Подарки, которые сейчас можно выиграть. */
  gifts: RoadGift[];
  game: RoadGame | null;
  history: { id: string; level: RoadLevel; amount: number; mult: number; payout: number; gift?: string }[];
}

/**
 * Вероятность машины на полосе step (с единицы), если предыдущие пройдены.
 * pass — шанс пройти первую полосу, %; дальше риск понемногу растёт: пройденные
 * полосы «вынимают» безопасные клетки из 25.
 */
export function roadRisk(pass: number, step: number) {
  return (ROAD_CELLS * (1 - pass / 100)) / (ROAD_CELLS - step + 1);
}

/** Наименьший допустимый шанс: ниже него последняя полоса становится непроходимой. */
export const roadMinPass = (level: RoadLevel) => (ROAD_LEVELS[level].lanes / ROAD_CELLS) * 100;

/** Множители всех полос в сотых долях (145 = ×1,45), округление вниз. */
export function roadMults(level: RoadLevel, pass: number, fee: number): number[] {
  let value = 100 - fee;
  return Array.from({ length: ROAD_LEVELS[level].lanes }, (_, i) => Math.floor((value /= 1 - roadRisk(pass, i + 1)) + 1e-9));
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
