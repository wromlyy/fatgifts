import { Injectable } from '@nestjs/common';
import type { Campaign } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Cached } from '../common/cached';

/** Активные акции с кешем 10 с. Множители действуют только на обычные призы. */
@Injectable()
export class CampaignsService {
  private readonly cache = new Cached<Campaign[]>(10_000, () => {
    const now = new Date();
    return this.prisma.campaign.findMany({
      where: { enabled: true, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: { startsAt: 'asc' },
    });
  });

  constructor(private readonly prisma: PrismaService) {}

  active(): Promise<Campaign[]> {
    return this.cache.get();
  }

  invalidate() {
    this.cache.invalidate();
  }
}
