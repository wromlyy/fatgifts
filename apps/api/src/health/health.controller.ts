import { Controller, Get, HttpCode, Res } from '@nestjs/common';
import type { Response } from 'express';
import { access, constants } from 'node:fs/promises';
import { PrismaService } from '../prisma/prisma.service';
import { LifecycleService } from '../common/lifecycle.service';
import { features, loadEnv } from '../config/env';
import { BotService } from '../bot/bot.service';

@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: LifecycleService,
    private readonly bot: BotService,
  ) {}

  /** Liveness + readiness. 200 — всё ок, 503 — БД недоступна или идёт остановка. */
  @Get('health')
  @HttpCode(200)
  async health(@Res({ passthrough: true }) res: Response) {
    const env = loadEnv();
    const checks: Record<string, 'ok' | 'fail' | 'skip'> = {};

    try {
      await this.prisma.reader.$queryRawUnsafe('SELECT 1');
      checks.database = 'ok';
    } catch {
      checks.database = 'fail';
    }

    if (this.prisma.isSqlite) {
      try {
        await access(env.DATA_DIR, constants.W_OK);
        checks.dataVolume = 'ok';
      } catch {
        checks.dataVolume = 'fail';
      }
    } else {
      checks.dataVolume = 'skip';
    }

    const healthy = !this.lifecycle.isShuttingDown && checks.database === 'ok' && checks.dataVolume !== 'fail';
    if (!healthy) res.status(503);

    // Состояние бота на код ответа не влияет: перезапуск контейнера связь с Telegram не чинит. Текст ошибки — в админке.
    const { ready, updates, lastUpdateAt } = this.bot.status;
    return {
      status: healthy ? 'ok' : this.lifecycle.isShuttingDown ? 'shutting_down' : 'degraded',
      uptimeSec: Math.round(process.uptime()),
      startedAt: this.lifecycle.startedAt.toISOString(),
      checks,
      bot: { ready, updates, lastUpdateAt },
      features: features(env),
    };
  }
}
