import { Body, Controller, Headers, HttpCode, Logger, Post, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { BotService } from './bot.service';
import { loadEnv } from '../config/env';

/** Webhook Telegram: проверка X-Telegram-Bot-Api-Secret-Token, затем обработка апдейта. */
@Controller('bot')
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);
  private readonly secret = loadEnv().WEBHOOK_SECRET ?? '';

  constructor(private readonly bot: BotService) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Headers('x-telegram-bot-api-secret-token') token: string | undefined, @Body() update: unknown) {
    const a = Buffer.from(token ?? '');
    const b = Buffer.from(this.secret);
    if (!this.secret || a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();
    try {
      await this.bot.handleUpdate(update);
    } catch (err) {
      // 200 всегда: иначе Telegram будет повторять апдейт; ошибки — в логах.
      // chat not found / blocked — штатная ситуация (пользователь закрыл диалог), не error.
      const msg = String((err as Error)?.message ?? err);
      if (/chat not found|bot was blocked|user is deactivated|peer_id_invalid/i.test(msg)) {
        this.logger.warn({ msg: 'update skipped: chat unavailable', error: msg });
      } else {
        this.logger.error({ msg: 'update failed', error: msg });
      }
    }
    return { ok: true };
  }
}
