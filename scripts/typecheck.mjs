#!/usr/bin/env node
/**
 * Проверка типов всего монорепо без глобального pnpm.
 *   npm run typecheck   (или: node scripts/typecheck.mjs)
 *
 * 1. Если зависимостей нет — ставит их через `pnpm` из PATH или `corepack pnpm`
 *    (corepack входит в Node 20, глобальная установка pnpm не нужна).
 * 2. Собирает @fw/shared (его dist нужен остальным пакетам).
 * 3. Генерирует Prisma Client и по очереди запускает tsc --noEmit для api, webapp, admin.
 *
 * На машинах с малым объёмом памяти tsc для api (типы gramJS и AWS SDK) требует ~1 ГБ:
 * скрипт поднимает лимит кучи и, если есть sudo без пароля и нет swap, подключает swap-файл.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const quiet = process.argv.includes('--quiet');

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? root, stdio: quiet && !opts.loud ? 'pipe' : 'inherit', env: { ...process.env, ...opts.env }, encoding: 'utf8' });
  if (r.status !== 0) {
    if (quiet && r.stdout) process.stdout.write(r.stdout);
    if (quiet && r.stderr) process.stderr.write(r.stderr);
  }
  return r.status ?? 1;
}

function has(cmd) {
  return spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' }).status === 0;
}

function pnpm(args, cwd) {
  if (has('pnpm')) return run('pnpm', args, { cwd });
  return run('corepack', ['pnpm', ...args], { cwd, env: { COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' } });
}

function ensureSwap() {
  if (process.platform !== 'linux') return;
  try {
    const meminfo = readFileSync('/proc/meminfo', 'utf8');
    const swap = Number(/SwapTotal:\s+(\d+)/.exec(meminfo)?.[1] ?? 0);
    if (swap > 0 || os.totalmem() > 1.5 * 1024 ** 3) return;
    if (spawnSync('sudo', ['-n', 'true'], { stdio: 'ignore' }).status !== 0) return;
    const sh = 'test -f /swapfile || (fallocate -l 1536M /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=1536 status=none); chmod 600 /swapfile; (/sbin/mkswap /swapfile || mkswap /swapfile) >/dev/null 2>&1; /sbin/swapon /swapfile 2>/dev/null || swapon /swapfile 2>/dev/null || true';
    spawnSync('sudo', ['-n', 'sh', '-c', sh], { stdio: 'ignore' });
  } catch {
    /* best effort */
  }
}

function tscBin(pkgDir) {
  const req = createRequire(join(pkgDir, 'package.json'));
  return req.resolve('typescript/bin/tsc');
}

const steps = [];
const step = (name, fn) => steps.push([name, fn]);

step('зависимости', () => {
  const ok = ['apps/api', 'apps/webapp', 'apps/admin', 'packages/shared'].every((p) => existsSync(join(root, p, 'node_modules', 'typescript')));
  if (ok) return 0;
  return pnpm(['install', '--frozen-lockfile', '--network-concurrency', '4', '--child-concurrency', '1', '--reporter=append-only']);
});

step('сборка @fw/shared', () => {
  const dir = join(root, 'packages/shared');
  const tsc = tscBin(dir);
  return run('node', [tsc, '-p', 'tsconfig.esm.json'], { cwd: dir }) || run('node', [tsc, '-p', 'tsconfig.cjs.json'], { cwd: dir }) || run('node', ['scripts/mark-cjs.mjs'], { cwd: dir });
});

step('Prisma Client', () => {
  const dir = join(root, 'apps/api');
  const req = createRequire(join(dir, 'package.json'));
  const prisma = req.resolve('prisma/build/index.js');
  return run('node', [prisma, 'generate'], { cwd: dir, env: { DATABASE_URL: process.env.DATABASE_URL ?? 'file:./dev.db', PRISMA_HIDE_UPDATE_MESSAGE: '1' } });
});

for (const [pkg, heap] of [['apps/api', 1200], ['apps/webapp', 900], ['apps/admin', 900]]) {
  step(`tsc ${pkg}`, () => {
    const dir = join(root, pkg);
    return run('node', [`--max-old-space-size=${heap}`, tscBin(dir), '-p', 'tsconfig.json', '--noEmit'], { cwd: dir });
  });
}

ensureSwap();
for (const [name, fn] of steps) {
  const started = Date.now();
  const code = fn();
  if (!quiet) console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name} (${((Date.now() - started) / 1000).toFixed(1)} с)`);
  if (code !== 0) {
    console.error(`typecheck: шаг «${name}» завершился с кодом ${code}`);
    process.exit(code);
  }
}
if (!quiet) console.log('typecheck: все пакеты без ошибок');
