export type CryptoProviderId = 'cryptobot' | 'xrocket' | 'wallet';
export interface TopupMethods {
  /** Подключённые в админке кошельки. */
  providers: CryptoProviderId[];
  usdPerStar: number;
  gramBonusPercent: number;
  minStars: number;
  maxStars: number;
  coinsPerStar: number;
}

/** Цена в долларах (вверх до цента) и сколько звёзд придёт на баланс (бонус — вниз до целого). */
export function cryptoTopup(m: Pick<TopupMethods, 'usdPerStar' | 'gramBonusPercent' | 'coinsPerStar'>, stars: number, gram: boolean) {
  const base = stars * m.coinsPerStar;
  return {
    usd: (Math.max(1, Math.ceil(stars * m.usdPerStar * 100 - 1e-6)) / 100).toFixed(2),
    coins: base + (gram ? Math.floor((base * m.gramBonusPercent) / 100 + 1e-9) : 0),
  };
}
