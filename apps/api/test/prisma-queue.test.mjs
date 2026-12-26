import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'fw-queue-'));
process.env.DATABASE_URL = `file:${join(dir, 'app.db')}`;
const { PrismaService } = createRequire(import.meta.url)('../dist/prisma/prisma.service.js');

test('SQLite: наплыв записей не блокирует базу, транзакции целые', { timeout: 60_000 }, async (t) => {
  execFileSync(join(apiDir, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: apiDir, stdio: 'pipe' });
  const db = new PrismaService();
  await db.onModuleInit();
  t.after(async () => {
    await db.onModuleDestroy();
    rmSync(dir, { recursive: true, force: true });
  });
  const synchronous = async () => Number((await db.$queryRawUnsafe('PRAGMA synchronous'))[0].synchronous);
  const count = async () => Number((await db.systemMeta.findUnique({ where: { key: 'n' } })).value);
  await db.systemMeta.create({ data: { key: 'n', value: '0' } });

  // Каждая транзакция читает, ждёт и пишет: потерянных обновлений быть не должно.
  const bump = () =>
    db.$transaction(async (tx) => {
      const n = Number((await tx.systemMeta.findUnique({ where: { key: 'n' } })).value);
      await db.systemMeta.count(); // чтение вне транзакции не ждёт запись
      await new Promise((r) => setTimeout(r, 2));
      await tx.systemMeta.update({ where: { key: 'n' }, data: { value: String(n + 1) } });
      assert.equal((await tx.systemMeta.findUnique({ where: { key: 'n' } })).value, String(n + 1), 'транзакция видит свои записи');
      assert.equal(await count(), n, 'снаружи незавершённая запись не видна');
    });
  await Promise.all(Array.from({ length: 200 }, (_, i) => (i % 2 ? bump() : db.systemMeta.create({ data: { key: `k${i}`, value: '' } }))));
  assert.equal(await count(), 100);
  assert.equal(await db.systemMeta.count(), 101);

  await assert.rejects(db.$transaction(async (tx) => { await tx.systemMeta.update({ where: { key: 'n' }, data: { value: 'x' } }); throw Error('откат'); }), /откат/);
  assert.equal(await count(), 100, 'ошибка откатывает транзакцию и не останавливает очередь');
  await db.$transaction([db.systemMeta.update({ where: { key: 'n' }, data: { value: '7' } }), db.systemMeta.create({ data: { key: 'batch', value: '' } })]);
  assert.equal(await count(), 7);
  assert.equal(await synchronous(), 1, 'записи не ждут fsync');
});
