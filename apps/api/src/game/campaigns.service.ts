import { Injectable } from '@nestjs/common';
import type { Campaign } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Активные акции с кешем 10 с. Множители действуют только на обычные призы. */
@Injectable()
export class CampaignsService {
  private cache: { at: number; value: Campaign[] } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async active(): Promise<Campaign[]> {
    if (this.cache && Date.now() - this.cache.at < 10_000) return this.cache.value;
    const now = new Date();
    const value = await this.prisma.campaign.findMany({
      where: { enabled: true, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: { startsAt: 'asc' },
    });
    this.cache = { at: Date.now(), value };
    return value;
  }

  invalidate() {
    this.cache = null;
  }
}
