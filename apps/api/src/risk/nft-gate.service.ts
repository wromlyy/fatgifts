import { Injectable } from '@nestjs/common';
import type { Prisma, Prize, User } from '@prisma/client';
import { SettingsService } from '../settings/settings.service';
import { startOfUtcDay, startOfUtcWeek } from '../common/util';

export interface NftGateResult {
  allowed: boolean;
  reasons: string[];
}

/**
 * Допуск к ультра-редкому призу. Вызывается внутри транзакции прокрута,
 * когда RNG уже выбрал NFT. Если что-то не выполнено — прокрут становится «Пусто».
 */
@Injectable()
export class NftGateService {
  constructor(private readonly settings: SettingsService) {}

  async check(tx: Prisma.TransactionClient, user: User, prize: Prize): Promise<NftGateResult> {
    const cfg = await this.settings.get('nft');
    const reasons: string[] = [];
    const now = new Date();
    if (prize.stock !== null && prize.stock <= 0) reasons.push('out_of_stock');
    if (!user.captchaPassedAt) reasons.push('captcha_not_passed');
    if (user.riskScore > cfg.maxRiskScore) reasons.push('risk_too_high');
    if (user.shadowBanned || user.status !== 'ACTIVE') reasons.push('user_restricted');
    const ageDays = (now.getTime() - user.createdAt.getTime()) / 86_400_000;
    if (ageDays < cfg.minAccountAgeDays) reasons.push('account_too_young');

    const dailyLimit = prize.dailyLimit ?? cfg.dailyLimit;
    const weeklyLimit = prize.weeklyLimit ?? cfg.weeklyLimit;
    const [today, week] = await Promise.all([
      tx.spin.count({ where: { prizeId: prize.id, createdAt: { gte: startOfUtcDay(now) } } }),
      tx.spin.count({ where: { prizeId: prize.id, createdAt: { gte: startOfUtcWeek(now) } } }),
    ]);
    if (today >= dailyLimit) reasons.push('daily_limit');
    if (week >= weeklyLimit) reasons.push('weekly_limit');
    return { allowed: reasons.length === 0, reasons };
  }
}
