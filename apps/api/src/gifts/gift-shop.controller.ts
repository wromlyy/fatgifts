import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { User } from '@prisma/client';
import { CurrentUser, UserGuard } from '../auth/guards';
import { AdminGuard, AdminPrincipal, CurrentAdmin } from '../admin/admin-auth';
import { RateLimit } from '../common/rate-limit';
import { AuditService } from '../common/audit.service';
import { SettingsService } from '../settings/settings.service';
import { GiftShopService } from './gift-shop.service';

const BuyBody = z.object({ giftId: z.string().min(1).max(64), key: z.string().min(8).max(64) });
const SettingsBody = z.object({
  enabled: z.boolean().optional(),
  markupPercent: z.number().min(0).max(1000).optional(),
  allowedGiftIds: z.array(z.string().min(1).max(64)).max(500).optional(),
  dailyLimitPerUser: z.number().int().min(0).max(1000).optional(),
});

/** Магазин подарков для игрока: GET /api/gift-shop, POST /api/gift-shop/buy. */
@Controller('gift-shop')
@UseGuards(UserGuard)
export class GiftShopController {
  constructor(private readonly shop: GiftShopService) {}

  @Get()
  async list(@CurrentUser() user: User) {
    const [cat, history] = await Promise.all([this.shop.catalog(false), this.shop.history(user.id)]);
    return { ...cat, balance: user.coins, history };
  }

  @Post('buy')
  @RateLimit({ limit: 10, windowSec: 60 })
  async buy(@CurrentUser() user: User, @Body() body: unknown) {
    const { giftId, key } = BuyBody.parse(body ?? {});
    return this.shop.buy(user, giftId, key);
  }
}

/** Админка магазина: каталог (включая непродаваемые), настройки, история, баланс бота. */
@Controller('admin/gift-shop')
@UseGuards(AdminGuard)
export class AdminGiftShopController {
  constructor(
    private readonly shop: GiftShopService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async overview(@Query('refresh') refresh?: string) {
    if (refresh) await this.shop.telegramGifts(true).catch(() => undefined);
    const [cat, settings, history, botBalance] = await Promise.all([
      this.shop.catalog(true),
      this.settings.get('giftShop'),
      this.shop.adminHistory(),
      this.shop.botBalance(),
    ]);
    return { ...cat, settings, history, botBalance };
  }

  @Put('settings')
  async update(@Body() body: unknown, @CurrentAdmin() admin: AdminPrincipal) {
    const patch = SettingsBody.parse(body ?? {});
    const next = await this.settings.update('giftShop', patch, admin.telegramId);
    await this.audit.admin(admin, 'giftShop.settings', null, patch);
    return next;
  }
}
