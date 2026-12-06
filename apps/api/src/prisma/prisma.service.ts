import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../config/env';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  readonly isSqlite = loadEnv().DATABASE_URL.startsWith('file:');

  async onModuleInit() {
    await this.$connect();
    if (this.isSqlite) {
      // PRAGMA возвращают строки, поэтому $queryRawUnsafe, а не $executeRaw.
      await this.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
      await this.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
      await this.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
      await this.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
      this.logger.log({ msg: 'sqlite pragmas applied', journal_mode: 'WAL', busy_timeout: 5000 });
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
