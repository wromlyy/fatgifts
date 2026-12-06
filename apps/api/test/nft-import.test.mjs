// Разбор NFT по ссылке без сети: node --test apps/api/test/ (после сборки api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseNftPage, parseFragmentJson, isAllowedNftHost, attrLabel, baseTitle } = require('../dist/gifts/nft-import.core.js');
const html = readFileSync(new URL('./fixtures/nft-plushpepe-1.html', import.meta.url), 'utf8');

test('страница t.me/nft: картинка, название и характеристики с редкостью', () => {
  const d = parseNftPage(html);
  assert.equal(d.title, 'Plush Pepe #1');
  assert.match(d.imageUrl, /^https:\/\/cdn\d*\.telesco\.pe\//);
  assert.deepEqual(d.model, { name: 'Pumpkin', rarity: 3 });
  assert.deepEqual(d.backdrop, { name: 'Onyx Black', rarity: 2 });
  assert.deepEqual(d.symbol, { name: 'Illuminati', rarity: 0.5 });
  assert.ok(d.issued && d.issued.includes('/'), `issued: ${d.issued}`);
  assert.equal(attrLabel(d.symbol), 'Illuminati · 0,5%');
  assert.equal(baseTitle(d.title, 'PlushPepe'), 'Plush Pepe');
});

test('не страница NFT → пустые характеристики', () => {
  const d = parseNftPage('<html><meta property="og:title" content="Telegram"></html>');
  assert.equal(d.title, null);
  assert.equal(d.model, null);
});

test('запасной JSON с Fragment', () => {
  const d = parseFragmentJson({ name: 'Plush Pepe #1', image: 'https://nft.fragment.com/gift/plushpepe-1.webp', attributes: [{ trait_type: 'Model', value: 'Pumpkin' }, { trait_type: 'Backdrop', value: 'Onyx Black' }, { trait_type: 'Symbol', value: 'Illuminati' }] });
  assert.equal(d.title, 'Plush Pepe #1');
  assert.deepEqual(d.model, { name: 'Pumpkin', rarity: null });
  assert.equal(attrLabel(d.backdrop), 'Onyx Black');
});

test('скачивание только с разрешённых адресов (SSRF)', () => {
  for (const ok of ['https://t.me/nft/PlushPepe-1', 'https://cdn4.telesco.pe/file/x.jpg', 'https://nft.fragment.com/gift/plushpepe-1.webp']) assert.ok(isAllowedNftHost(ok), ok);
  for (const bad of ['http://t.me/nft/x-1', 'https://evil.com/x.jpg', 'https://t.me.evil.com/x', 'https://169.254.169.254/', 'file:///etc/passwd', 'нет']) assert.equal(isAllowedNftHost(bad), false, bad);
});
