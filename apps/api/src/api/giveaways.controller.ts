import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { z } from 'zod';
import { CurrentUser, UserGuard } from '../auth/guards';
import { RateLimit } from '../common/rate-limit';
import { GiveawaysService } from '../giveaways/giveaways.service';
import { PaymentsService } from '../payments/payments.service';

/** Розыгрыши в Mini App: витрина, карточка с условиями, вступление. */
@Controller('giveaways')
@UseGuards(UserGuard)
export class GiveawaysController {
  constructor(
    private readonly giveaways: GiveawaysService,
    private readonly payments: PaymentsService,
  ) {}

  @Get()
  list(@CurrentUser() user: User) {
    return this.giveaways.list(user);
  }

  @Get(':id')
  @RateLimit({ limit: 60, windowSec: 60 })
  detail(@CurrentUser() user: User, @Param('id') id: string, @Query('check') check?: string) {
    return this.giveaways.detail(user, id, check === '1');
  }

  @Post(':id/join')
  @RateLimit({ limit: 10, windowSec: 60 })
  join(@CurrentUser() user: User, @Param('id') id: string, @Body() body: unknown) {
    z.object({ key: z.string().min(8).max(64).optional() }).parse(body ?? {});
    return this.giveaways.join(user, id, (u, g, amount) => this.payments.createGiveawayInvoice(u, g, amount));
  }
}
