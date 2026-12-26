import { Injectable, OnModuleInit } from '@nestjs/common';
import { Subject } from 'rxjs';
import { FeedItemDto } from '@fw/shared';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../common/events.service';
import { Cached } from '../common/cached';
import { maskName } from '../common/util';
import { prizeDto } from './wheel.service';

/** Лента реальных выигрышей (без «Пусто» и теневых прокрутов) + live-поток SSE. */
@Injectable()
export class FeedService implements OnModuleInit {
  readonly stream = new Subject<FeedItemDto>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  onModuleInit() {
    this.events.on('spin.created', async ({ spinId, prizeType, shadow }) => {
      if (shadow || prizeType === 'EMPTY') return;
      const spin = await this.prisma.spin.findUnique({ where: { id: spinId }, include: { prize: true, user: true } });
      if (spin) this.stream.next(this.toDto(spin));
    });
  }

  private toDto(s: { id: string; createdAt: Date; prize: Parameters<typeof prizeDto>[0]; user: { username: string | null; firstName: string | null } }): FeedItemDto {
    return { id: s.id, maskedName: maskName(s.user.username, s.user.firstName), prize: prizeDto(s.prize), createdAt: s.createdAt.toISOString() };
  }

  /** Первая страница одинакова для всех; новые выигрыши приходят через SSE. */
  private readonly latest = new Cached(3_000, () => this.load(30));

  recent(limit = 30, before?: string): Promise<FeedItemDto[]> {
    return limit === 30 && !before ? this.latest.get() : this.load(limit, before);
  }

  private async load(limit: number, before?: string): Promise<FeedItemDto[]> {
    const spins = await this.prisma.spin.findMany({
      where: { shadow: false, prize: { type: { not: 'EMPTY' } }, ...(before ? { createdAt: { lt: new Date(before) } } : {}) },
      include: { prize: true, user: { select: { username: true, firstName: true } } },
      orderBy: { createdAt: 'desc' },
      take: Math.min(50, limit),
    });
    return spins.map((s) => this.toDto(s));
  }
}
