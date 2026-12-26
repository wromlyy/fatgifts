import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { features, loadEnv } from './config/env';
import { JsonLogger } from './common/json-logger';
import { LifecycleService } from './common/lifecycle.service';
import { mountStatic } from './static';
import { BackupService } from './system/backup.service';
import { PrismaService } from './prisma/prisma.service';
import express from 'express';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';

// Node даёт на подключение к каждому адресу 250 мс; до api.telegram.org с хостинга бывает дольше, и запрос падал с ETIMEDOUT.
setDefaultAutoSelectFamilyAttemptTimeout(3000);

async function bootstrap() {
  const env = loadEnv();
  const logger = new JsonLogger(env.LOG_LEVEL);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger,
    bufferLogs: true,
    rawBody: true, // нужен для проверки подписи webhook и платёжных апдейтов
  });
  app.useLogger(logger);
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.set('client ip header', env.CLIENT_IP_HEADER);
  app.disable('x-powered-by');
  app.setGlobalPrefix('api', { exclude: ['health', 'bot/(.*)'] });
  // Загрузка медиа из админки — сырым телом (image/*, video/mp4), остальное JSON до 1 МБ.
  app.use('/api/admin/upload', express.raw({ type: ['image/*', 'video/mp4', 'video/webm'], limit: '20mb' }));
  // Файл сессии юзербота (.session, SQLite) — сырым телом, любой content-type.
  app.use('/api/admin/gift/session-file', express.raw({ type: () => true, limit: '5mb' }));
  app.useBodyParser('json', { limit: '1mb' });

  const { webappDir, adminDir } = mountStatic(app, env.DATA_DIR);

  const lifecycle = app.get(LifecycleService);
  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    lifecycle.markShuttingDown(signal);
    const forceTimer = setTimeout(() => {
      logger.error({ msg: 'forced exit after shutdown timeout' }, undefined, 'Bootstrap');
      process.exit(1);
    }, env.SHUTDOWN_TIMEOUT_MS + 5_000);
    forceTimer.unref();
    // 1) Дожидаемся текущей критичной работы (например, отправки подарка).
    const drained = await lifecycle.drain(env.SHUTDOWN_TIMEOUT_MS);
    if (!drained) logger.warn({ msg: 'in-flight work did not finish before timeout' }, 'Bootstrap');
    // 1b) Последний бэкап БД в Telegram, чтобы изменения до передеплоя не потерялись.
    try {
      if (app.get(PrismaService).isSqlite && env.BOT_TOKEN) {
        await Promise.race([app.get(BackupService).run('shutdown'), new Promise((r) => setTimeout(r, 15_000))]);
      }
    } catch (err) {
      logger.warn({ msg: 'shutdown backup failed', error: String((err as Error)?.message ?? err) }, 'Bootstrap');
    }
    // 2) Закрываем модули (OnModuleDestroy/OnApplicationShutdown: юзербот, очереди, БД).
    await app.close();
    logger.log({ msg: 'shutdown complete', signal }, 'Bootstrap');
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ msg: 'unhandledRejection', reason: String(reason) }, undefined, 'Process');
  });

  await app.listen(env.PORT, '0.0.0.0');
  logger.log(
    {
      msg: 'server started',
      port: env.PORT,
      env: env.NODE_ENV,
      features: features(env),
      webapp: Boolean(webappDir),
      admin: Boolean(adminDir),
    },
    'Bootstrap',
  );
}

bootstrap().catch((err) => {
  process.stderr.write(
    JSON.stringify({ ts: new Date().toISOString(), level: 'error', context: 'Bootstrap', msg: String(err?.message ?? err) }) +
      '\n',
  );
  process.exit(1);
});
