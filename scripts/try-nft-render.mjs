#!/usr/bin/env node
// Проверка отрисовки NFT для розыгрышей: node scripts/try-nft-render.mjs https://t.me/nft/PlushPepe-1 [out.mp4]
// Качает nft.fragment.com/gift/<slug>-<num>.lottie.json и .large.jpg, рисует MP4 через scripts/nft_render.py (rlottie + ffmpeg).
// Python с rlottie-python и Pillow: переменная NFT_PYTHON (по умолчанию python3).
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const link = process.argv[2];
const out = resolve(process.argv[3] ?? join(here, '..', '..', 'out', 'nft-test.mp4'));
const m = /(?:t\.me\/nft\/|nft\.fragment\.com\/gift\/)?([A-Za-z0-9]+)-(\d{1,9})/.exec(link ?? '');
if (!m) {
  console.error('Ссылка не похожа на NFT. Пример: https://t.me/nft/PlushPepe-1');
  process.exit(2);
}
const slug = m[1].toLowerCase();
const num = Number(m[2]);
const base = `https://nft.fragment.com/gift/${slug}-${num}`;

async function download(url, path, max = 5 * 1024 * 1024) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > max) throw new Error(`${url}: больше ${max} байт`);
    writeFileSync(path, buf);
    return buf.length;
  } finally {
    clearTimeout(t);
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'nftr-'));
try {
  const lottie = join(tmp, 'a.lottie.json');
  const poster = join(tmp, 'a.large.jpg');
  await download(`${base}.lottie.json`, lottie);
  const hasPoster = await download(`${base}.large.jpg`, poster).then(() => true, () => false);
  mkdirSync(dirname(out), { recursive: true });
  const py = process.env.NFT_PYTHON || 'python3';
  const r = spawnSync(py, [join(here, 'nft_render.py'), lottie, hasPoster ? poster : '-', String(num), out], { encoding: 'utf8', timeout: 120_000 });
  if (r.status !== 0) {
    console.error('Отрисовка не удалась:', r.error?.message ?? r.stderr);
    process.exit(1);
  }
  console.log(JSON.stringify({ slug, num, out, ...JSON.parse(r.stdout.trim().split('\n').pop()) }, null, 2));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
