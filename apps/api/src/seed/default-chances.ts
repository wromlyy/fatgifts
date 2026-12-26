import { PPM_TOTAL } from '@fw/shared';
import { SEED_PRIZES } from './seed';

export interface ChancePrize {
  id: string;
  slug: string;
  type: string;
  enabled: boolean;
  weightPpm: number;
  premiumWeightPpm: number;
  sectors: { wheel: string; enabled: boolean }[];
}

/**
 * Исходные шансы призов на обоих колёсах («Сбросить все шансы» в админке).
 * NFT и призы, которые админ добавил сам, не меняются: исходного шанса у них нет.
 * null — вместе с ними сумма больше 100%.
 */
export function defaultPrizeChances(prizes: ChancePrize[]): { id: string; weightPpm: number; premiumWeightPpm: number }[] | null {
  const seeds = new Map(SEED_PRIZES.map((p) => [p.slug, p]));
  const onPremium = (p: ChancePrize) => p.enabled && p.sectors.some((s) => s.wheel === 'PREMIUM' && s.enabled);
  const premium = new Map<string, number>();
  const share = (cost: number, ppm: number) => {
    const group = prizes.filter((p) => onPremium(p) && p.type === 'REAL' && seeds.get(p.slug)?.coinValue === cost);
    group.forEach((p, i) => premium.set(p.id, Math.floor(ppm / group.length) + (i === 0 ? ppm % group.length : 0)));
  };
  // Те же доли, что в applyPremiumChances, но только между подарками, которые стоят на колесе.
  share(100, 15_000);
  share(50, 25_000);

  const next = prizes.map((p) => {
    const seed = seeds.get(p.slug);
    if (!seed || p.type === 'NFT' || p.type === 'EMPTY') return p;
    // Ракета и ангел делят один вес (см. addAngelToWheels).
    const weightPpm = p.slug === 'rocket' || p.slug === 'angel' ? 1_100 : seed.weightPpm;
    return { ...p, weightPpm, premiumWeightPpm: p.slug === 'caps' ? 100_000 : (premium.get(p.id) ?? 0) };
  });
  const filled = next.filter((p) => p.enabled && p.type !== 'EMPTY');
  const rest = PPM_TOTAL - filled.reduce((sum, p) => sum + p.weightPpm, 0);
  if (rest < 0 || filled.filter(onPremium).reduce((sum, p) => sum + p.premiumWeightPpm, 0) > PPM_TOTAL) return null;
  const empty = next.find((p) => p.type === 'EMPTY' && p.enabled);
  return next.map((p) => ({ id: p.id, weightPpm: p.type === 'EMPTY' ? (p === empty ? rest : 0) : p.weightPpm, premiumWeightPpm: p.premiumWeightPpm }));
}
