#!/usr/bin/env node
// Переключение провайдера Prisma: sqlite <-> postgresql.
// Использование: pnpm db:switch postgresql | sqlite
// После переключения на postgresql удалите старые SQLite-миграции и создайте
// базовую миграцию заново: `pnpm --filter @fw/api prisma migrate dev --name init`.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const target = process.argv[2];
if (!['sqlite', 'postgresql'].includes(target)) {
  console.error('Usage: switch-db-provider.mjs <sqlite|postgresql>');
  process.exit(1);
}

const prismaDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'prisma');
const schemaPath = join(prismaDir, 'schema.prisma');
const lockPath = join(prismaDir, 'migrations', 'migration_lock.toml');

const schema = readFileSync(schemaPath, 'utf8');
const next = schema.replace(
  /(datasource db \{[^}]*provider\s*=\s*")(sqlite|postgresql)(")/,
  `$1${target}$3`,
);
if (next === schema && !schema.includes(`provider = "${target}"`)) {
  console.error('datasource provider not found in schema.prisma');
  process.exit(1);
}
writeFileSync(schemaPath, next);

const lock = readFileSync(lockPath, 'utf8').replace(/provider = "(sqlite|postgresql)"/, `provider = "${target}"`);
writeFileSync(lockPath, lock);

console.log(`Prisma provider -> ${target}. Не забудьте обновить DATABASE_URL и пересоздать миграции.`);
