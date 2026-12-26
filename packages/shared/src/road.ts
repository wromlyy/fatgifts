/**
 * «Дорога»: игрок переходит полосы одну за другой и может забрать выигрыш
 * после любой. Шансы задаёт админка (settings.road), игроку они не отправляются:
 * он видит готовые множители, посчитанные из этих же шансов.
 */
export const ROAD_CELLS = 25;
export const ROAD_LEVELS = {
  EASY: { title: 'Лёгкая', lanes: 14, hit: 'hitEasy' },
  MEDIUM: { title: 'Средняя', lanes: 12, hit: 'hitMedium' },
  HARD: { title: 'Тяжёлая', lanes: 10, hit: 'hitHard' },
  HARDCORE: { title: 'Хардкор', lanes: 8, hit: 'hitHardcore' },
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
 * hit — шанс, что собьёт на первой полосе, %; дальше он понемногу растёт:
 * пройденные полосы «вынимают» безопасные клетки из 25.
 */
export function roadRisk(hit: number, step: number) {
  return (ROAD_CELLS * hit) / 100 / (ROAD_CELLS - step + 1);
}

/** Наибольший допустимый шанс наезда: выше него последняя полоса непроходима. */
export const roadMaxHit = (level: RoadLevel) => 100 - (ROAD_LEVELS[level].lanes * 100) / ROAD_CELLS;

/** Множители всех полос в сотых долях (145 = ×1,45), округление вниз. */
export function roadMults(level: RoadLevel, hit: number, fee: number): number[] {
  let value = 100 - fee;
  return Array.from({ length: ROAD_LEVELS[level].lanes }, (_, i) => Math.floor((value /= 1 - roadRisk(hit, i + 1)) + 1e-9));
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
export interface RoadRules { feePercent: number; maxBet: number; hitEasy: number; hitMedium: number; hitHard: number; hitHardcore: number }

/** Проверка шансов уровня: текст ошибки или null. Одна и та же для сервера и формы в админке. */
export function roadLevelError(level: RoadLevel, road: RoadRules): string | null {
  const { title, hit } = ROAD_LEVELS[level];
  const min = road.feePercent;
  const max = roadMaxHit(level);
  if (!(road[hit] >= min && road[hit] <= max)) return `${title}: шанс наезда от ${min}% (комиссия, иначе множитель будет меньше ×1) до ${max}%`;
  const top = roadPayout(road.maxBet, roadMults(level, road[hit], road.feePercent).at(-1)!);
  return top > ROAD_MAX_WIN ? `${title}: выигрыш может дойти до ${top.toLocaleString('ru-RU')} ★. Уменьшите шанс наезда или максимальную ставку` : null;
}
