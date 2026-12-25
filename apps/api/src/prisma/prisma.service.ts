import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient, type Prisma } from '@prisma/client';
import { loadEnv } from '../config/env';

export function databaseOptions(url: string): Prisma.PrismaClientOptions {
  if (!url.startsWith('file:')) return {};
  // Prisma sets busy_timeout per connection from socket_timeout (seconds).
  // Keep DATABASE_URL unchanged for backups and the CLI, which use the file path.
  const [file, query] = url.split('?', 2);
  const params = new URLSearchParams(query);
  params.set('socket_timeout', '10');
  if (!params.has('connection_limit')) params.set('connection_limit', '4');
  return {
    datasourceUrl: file + '?' + params,
    transactionOptions: { maxWait: 10000, timeout: 15000 },
  };
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  readonly isSqlite = loadEnv().DATABASE_URL.startsWith('file:');

  constructor() {
    super(databaseOptions(loadEnv().DATABASE_URL));
  }

  async onModuleInit() {
    await this.$connect();
    if (this.isSqlite) {
      await this.$queryRawUnsafe('PRAGMA busy_timeout = 10000;');
      const mode = await this.$queryRawUnsafe<{ journal_mode: string }[]>('PRAGMA journal_mode = WAL;');
      await this.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
      await this.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
      this.logger.log({ msg: 'sqlite pragmas applied', journal_mode: mode[0]?.journal_mode, busy_timeout: 10000 });
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
