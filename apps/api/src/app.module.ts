import { ArenaController } from './api/arena.controller';
import { RoadController } from './api/road.controller';
import { MinesController } from './api/mines.controller';
import { UpgradeController } from './api/upgrade.controller';
import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { LifecycleService } from './common/lifecycle.service';
import { KvService } from './common/kv.service';
import { EventsService } from './common/events.service';
import { AuditService } from './common/audit.service';
import { RateLimitGuard } from './common/rate-limit';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { AuthContextMiddleware } from './auth/auth.middleware';
import { UserGuard } from './auth/guards';
import { SettingsService } from './settings/settings.service';
import { TelegramService } from './telegram/telegram.service';
import { CampaignsService } from './game/campaigns.service';
import { PlayerService } from './game/player.service';
import { WheelService } from './game/wheel.service';
import { SpinService } from './game/spin.service';
import { InventoryService } from './game/inventory.service';
import { ReferralsService } from './game/referrals.service';
import { TasksService } from './game/tasks.service';
import { FeedService } from './game/feed.service';
import { CaptchaService } from './captcha/captcha.service';
import { ChannelsService } from './channels/channels.service';
import { FingerprintService } from './risk/fingerprint.service';
import { RiskService } from './risk/risk.service';
import { NftGateService } from './risk/nft-gate.service';
import { CryptoPayService } from './payments/crypto-pay.service';
import { PaymentsService } from './payments/payments.service';
import { GiftAccountService } from './gifts/gift-account.service';
import { ManualGiftSender, UserbotGiftSender } from './gifts/gift-sender';
import { WithdrawalService } from './gifts/withdrawal.service';
import { GiftShopService } from './gifts/gift-shop.service';
import { NftImportService } from './gifts/nft-import.service';
import { NftPrizeService } from './gifts/nft-prize.service';
import { NftRenderService } from './gifts/nft-render.service';
import { IpGuardService } from './risk/ip-guard.service';
import { AdminIpController } from './risk/ip-guard.controller';
import { AdminGiftShopController, GiftShopController } from './gifts/gift-shop.controller';
import { GiftQueueService } from './gifts/gift-queue.service';
import { BotService } from './bot/bot.service';
import { NotifyService } from './bot/notify.service';
import { BroadcastService } from './bot/broadcast.service';
import { TriggersService } from './bot/triggers.service';
import { WebhookController } from './bot/webhook.controller';
import { StorageService } from './system/storage.service';
import { BackupService } from './system/backup.service';
import { SchedulerService } from './system/scheduler.service';
import { DecorService } from './system/decor.service';
import { StoryService } from './system/story.service';
import { AuthController } from './api/auth.controller';
import { GameController, PublicController } from './api/game.controller';
import { AdminGuard } from './admin/admin-auth';
import { AdminAuthController, AdminCoreController } from './admin/admin-core.controller';
import { AdminGameController } from './admin/admin-game.controller';
import { AdminOpsController } from './admin/admin-ops.controller';
import { AdminGiveawaysController } from './admin/admin-giveaways.controller';
import { GiveawaysController } from './api/giveaways.controller';
import { GiveawaysService } from './giveaways/giveaways.service';
import { MessagingService } from './system/messaging.service';
import { EmojiService } from './system/emoji.service';
import { ChatsService } from './channels/chats.service';
import { AdminBotService } from './bot/admin-bot.service';
import { CollectiblesService } from './game/collectibles.service';
import { WelcomeService } from './bot/welcome.service';

/** Один модуль на приложение: связи через EventsService, процесс единственный (юзербот). */
@Global()
@Module({
  imports: [PrismaModule],
  controllers: [ArenaController, RoadController, UpgradeController, MinesController, HealthController, WebhookController, AuthController, GameController, PublicController, AdminAuthController, AdminCoreController, AdminGameController, AdminOpsController, AdminGiveawaysController, GiveawaysController, GiftShopController, AdminGiftShopController, AdminIpController],
  providers: [
    LifecycleService, KvService, EventsService, AuditService, SettingsService, TelegramService, CampaignsService, PlayerService,
    WheelService, SpinService, InventoryService, ReferralsService, TasksService, FeedService, CaptchaService, ChannelsService,
    FingerprintService, RiskService, NftGateService, PaymentsService, CryptoPayService, GiftAccountService, UserbotGiftSender, ManualGiftSender,
    WithdrawalService, GiftShopService, NftImportService, NftPrizeService, NftRenderService, IpGuardService, GiftQueueService, BotService, NotifyService, BroadcastService, TriggersService, StorageService,
    BackupService, SchedulerService, DecorService, StoryService, GiveawaysService, MessagingService, EmojiService, ChatsService, AdminBotService, CollectiblesService, WelcomeService, UserGuard, AdminGuard,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
  exports: [LifecycleService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthContextMiddleware).forRoutes('*');
  }
}
