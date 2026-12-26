import { Injectable, Logger } from '@nestjs/common';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';
import { EventsService } from '../common/events.service';
import { loadEnv } from '../config/env';
import { TG_MAX_BYTES, deleteMessage, editBackup, sendBackup } from './tg-backup';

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

  async run(reason: 'daily' | 'manual' | 'auto' | 'shutdown'): Promise<{ file: string; size: number; uploaded: boolean }> {
    if (!this.prisma.isSqlite) throw new Error('Бэкап из приложения поддерживается для SQLite; для PostgreSQL используйте бэкапы провайдера');
    if (this.running) throw new Error('Бэкап уже выполняется');
    this.running = true;
    try {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const dir = join(this.env.DATA_DIR, 'backups');
      const file = join(dir, `app-${ts}.db`);
      // Путь формируется сервером, без пользовательского ввода. Снимок делает соединение для чтения: игроки не ждут.
      await this.prisma.reader.$executeRawUnsafe(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      const gz = await promisify(gzip)(await readFile(file), { level: 6 });
      await rm(file);
      const gzFile = `${file}.gz`;
      await (await import('node:fs/promises')).writeFile(gzFile, gz);
      let uploaded = false;
      if (this.storage.enabled) {
        await this.storage.uploadPrivate(`backups/app-${ts}.db.gz`, gz, 'application/gzip');
        uploaded = true;
      }
      if (await this.pushToTelegram(`app-${ts}.db.gz`, gz, reason)) uploaded = true;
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

  /** Копия в личку админам (закрепляется) — для автовосстановления, когда том данных стёрт. Хранится 3 последних. */
  private async pushToTelegram(name: string, gz: Buffer, reason: string): Promise<boolean> {
    const token = this.env.BOT_TOKEN;
    if (!token || this.env.ADMIN_IDS.length === 0) return false;
    if (gz.length > TG_MAX_BYTES) {
      this.events.emit('alert', { kind: 'backup_failed', text: 'Бэкап БД больше 49 МБ и не влезает в Telegram: подключите S3 или Postgres' });
      return false;
    }
    const prev = await this.prisma.systemMeta.findUnique({ where: { key: 'tgBackup' } });
    let sent: { chatId: string; messageId: number }[] = [];
    try {
      sent = (JSON.parse(prev?.value ?? '[]') as { chatId: string; messageId: number }[]) ?? [];
    } catch {
      sent = [];
    }
    // Один и тот же файл в одном закреплённом сообщении: обновляем его на месте, чтобы не спамить чат.
    const caption = `Бэкап БД · ${new Date().toISOString()}`;
    let ok = false;
    for (const last of [...sent].reverse()) {
      try {
        if (await editBackup(token, last.chatId, last.messageId, name, gz, caption)) {
          // Прежние версии держали до 3 сообщений: лишние удаляем, остаётся одно.
          for (const old of sent) if (old !== last) await deleteMessage(token, old.chatId, old.messageId);
          sent = [last];
          ok = true;
          break;
        }
      } catch (err) {
        this.logger.warn({ msg: 'telegram backup edit failed', error: String((err as Error)?.message ?? err) });
      }
    }
    if (!ok) {
      for (const chatId of this.env.ADMIN_IDS) {
        try {
          const messageId = await sendBackup(token, chatId, name, gz, caption);
          // Старые сообщения-бэкапы убираем: в чате остаётся ровно одно.
          for (const old of sent) await deleteMessage(token, old.chatId, old.messageId);
          sent = [{ chatId, messageId }];
          ok = true;
          break;
        } catch (err) {
          this.logger.warn({ msg: 'telegram backup failed', chatId, error: String((err as Error)?.message ?? err) });
        }
      }
    }
    if (!ok) {
      this.events.emit('alert', { kind: 'backup_failed', text: 'Бэкап в Telegram не отправлен: админу нужно написать боту /start' });
      return false;
    }
    await this.prisma.systemMeta.upsert({ where: { key: 'tgBackup' }, create: { key: 'tgBackup', value: JSON.stringify(sent) }, update: { value: JSON.stringify(sent) } });
    return true;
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
