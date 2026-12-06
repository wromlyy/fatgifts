#!/usr/bin/env node
// Проверка импорта NFT по ссылке (нужен интернет и собранный api):
//   node scripts/try-nft.mjs https://t.me/nft/PlushPepe-1
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { NftImportService } = require('../apps/api/dist/gifts/nft-import.service.js');

const mem = new Map();
const kv = {
  async getJson(k) { return mem.has(k) ? JSON.parse(mem.get(k)) : null; },
  async setJson(k, v) { mem.set(k, JSON.stringify(v)); },
};
const dir = '/tmp/try-nft-uploads';
mkdirSync(dir, { recursive: true });
const storage = {
  async uploadMedia(buf, type, folder) {
    const name = `nft-${Date.now()}.${type.split('/')[1] || 'bin'}`;
    writeFileSync(join(dir, name), buf);
    console.log(`image saved: ${join(dir, name)} (${buf.length} bytes, ${type})`);
    return `/uploads/${folder}/${name}`;
  },
};

const link = process.argv[2] || 'https://t.me/nft/PlushPepe-1';
const svc = new NftImportService(kv, storage);
try {
  const nft = await svc.fetchNft(link);
  console.log(JSON.stringify(nft, null, 2));
  const url = await svc.saveImage(nft);
  console.log('imageUrl after save:', url);
  console.log('prize fields:', NftImportService.prizeFields(nft));
  console.log('TRY_NFT_OK');
} catch (err) {
  console.error('TRY_NFT_FAILED:', err?.message ?? err);
  process.exit(1);
}
