/**
 * Восстановление БД из закреплённого бэкапа в Telegram. Запускается entrypoint-ом ТОЛЬКО если файла
 * базы нет (том данных стёрт):  node dist/cli/restore-backup.js
 * Код выхода 0 — восстановлено или бэкапа нет (чистый старт); 1 — ошибка (контейнер не стартует с пустой базой,
 * чтобы не затереть бэкап новым пустым).
 */
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { downloadFile, findPinnedBackup } from '../system/tg-backup';

const log = (level: string, msg: string) =>
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level, context: 'Restore', msg }) + '\n');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function attempt(): Promise<void> {
  const token = process.env.BOT_TOKEN;
  const url = process.env.DATABASE_URL ?? '';
  if (!token || !url.startsWith('file:')) return;
  const dbFile = url.slice(5);
  if (existsSync(dbFile)) return;
  const admins = (process.env.ADMIN_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const id of admins) {
    const found = await findPinnedBackup(token, id);
    if (!found) continue;
    log('info', `found pinned backup ${found.name} in chat ${id}`);
    const raw = gunzipSync(await downloadFile(token, found.fileId));
    if (raw.subarray(0, 15).toString('latin1') !== 'SQLite format 3') throw new Error('backup is not a SQLite file');
    mkdirSync(dirname(dbFile), { recursive: true });
    const tmp = `${dbFile}.restore`;
    writeFileSync(tmp, raw);
    rmSync(`${dbFile}-wal`, { force: true });
    rmSync(`${dbFile}-shm`, { force: true });
    renameSync(tmp, dbFile);
    log('warn', `database restored from Telegram backup (${raw.length} bytes)`);
    return;
  }
  log('info', 'no Telegram backup found, starting with a fresh database');
}

async function main() {
  let last: unknown;
  for (let i = 1; i <= 5; i++) {
    try {
      return await attempt();
    } catch (err) {
      last = err;
      log('warn', `restore attempt ${i} failed: ${String((err as Error)?.message ?? err)}`);
      await sleep(3000);
    }
  }
  throw last;
}

main().catch((err) => {
  log('error', `restore failed, refusing to start with an empty database: ${String((err as Error)?.message ?? err)}`);
  process.exit(1);
});
