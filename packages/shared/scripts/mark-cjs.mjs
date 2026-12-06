// Помечает dist/cjs как CommonJS, а dist/esm как ESM, чтобы Node и Vite
// однозначно понимали формат модулей без "type" в корневом package.json пакета.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const [dir, type] of [
  ['dist/cjs', 'commonjs'],
  ['dist/esm', 'module'],
]) {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ type }, null, 2) + '\n');
}
