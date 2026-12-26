import { Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { BotService } from './bot.service';
import { loadEnv } from '../config/env';

/** Webhook Telegram: проверка X-Telegram-Bot-Api-Secret-Token, затем обработка апдейта. */
@Controller('bot')
export class WebhookController {
  private readonly secret = loadEnv().WEBHOOK_SECRET ?? '';

  constructor(private readonly bot: BotService) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Headers('x-telegram-bot-api-secret-token') token: string | undefined, @Body() update: unknown) {
    const a = Buffer.from(token ?? '');
    const b = Buffer.from(this.secret);
    if (!this.secret || a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();
    await this.bot.handleUpdate(update);
    return { ok: true };
  }
}
