import { Injectable, Logger } from '@nestjs/common';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';
import { EventsService } from '../common/events.service';
import { loadEnv } from '../config/env';

/**
 * Бэкап SQLite: консистентный снимок `VACUUM INTO` (работает при WAL без остановки),
 * gzip, загрузка в S3 (backups/), локально хранятся последние 7.
 * Для PostgreSQL используйте бэкапы провайдера (pg_dump вне контейнера).
 */
@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);
  private readonly env = loadEnv();
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly events: EventsService,
  ) {}

  async run(reason: 'daily' | 'manual'): Promise<{ file: string; size: number; uploaded: boolean }> {
    if (!this.prisma.isSqlite) throw new Error('Бэкап из приложения поддерживается для SQLite; для PostgreSQL используйте бэкапы провайдера');
    if (this.running) throw new Error('Бэкап уже выполняется');
    this.running = true;
    try {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const dir = join(this.env.DATA_DIR, 'backups');
      const file = join(dir, `app-${ts}.db`);
      // Путь формируется сервером, без пользовательского ввода.
      await this.prisma.$executeRawUnsafe(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      const gz = gzipSync(await readFile(file), { level: 6 });
      await rm(file);
      const gzFile = `${file}.gz`;
      await (await import('node:fs/promises')).writeFile(gzFile, gz);
      let uploaded = false;
      if (this.storage.enabled) {
        await this.storage.uploadPrivate(`backups/app-${ts}.db.gz`, gz, 'application/gzip');
        uploaded = true;
      }
      await this.prune(dir);
      this.logger.log({ msg: 'backup done', reason, size: gz.length, uploaded });
      await this.prisma.systemMeta.upsert({ where: { key: 'lastBackup' }, create: { key: 'lastBackup', value: JSON.stringify({ at: new Date(), size: gz.length, uploaded, reason }) }, update: { value: JSON.stringify({ at: new Date(), size: gz.length, uploaded, reason }) } });
      return { file: gzFile, size: gz.length, uploaded };
    } catch (err) {
      this.events.emit('alert', { kind: 'backup_failed', text: `Бэкап БД не удался: ${String((err as Error)?.message ?? err)}` });
      throw err;
    } finally {
      this.running = false;
    }
  }

  private async prune(dir: string, keep = 7) {
    const files = (await readdir(dir)).filter((f) => f.endsWith('.db.gz')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - keep))) await rm(join(dir, f)).catch(() => undefined);
  }

  async listLocal() {
    const dir = join(this.env.DATA_DIR, 'backups');
    try {
      const files = (await readdir(dir)).filter((f) => f.endsWith('.db.gz')).sort().reverse();
      return Promise.all(files.map(async (f) => ({ name: f, size: (await stat(join(dir, f))).size })));
    } catch {
      return [];
    }
  }
}
