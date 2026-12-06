import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNftLink, nftFragmentUrls, nftPrizeSlug } from '../dist/esm/index.js';

test('parseNftLink: все формы ссылки на NFT', () => {
  const ok = { slug: 'PlushPepe', num: 1, url: 'https://t.me/nft/PlushPepe-1' };
  assert.deepEqual(parseNftLink('https://t.me/nft/PlushPepe-1'), ok);
  assert.deepEqual(parseNftLink('t.me/nft/PlushPepe-1'), ok);
  assert.deepEqual(parseNftLink('  https://t.me/nft/PlushPepe-1?start=abc#x '), ok);
  assert.deepEqual(parseNftLink('https://telegram.me/nft/PlushPepe-1'), ok);
  assert.deepEqual(parseNftLink('PlushPepe-1'), ok);
  assert.deepEqual(parseNftLink('https://nft.fragment.com/gift/plushpepe-1.webp'), { slug: 'plushpepe', num: 1, url: 'https://t.me/nft/plushpepe-1' });
  assert.deepEqual(parseNftLink('nft.fragment.com/gift/plushpepe-1.large.jpg'), { slug: 'plushpepe', num: 1, url: 'https://t.me/nft/plushpepe-1' });
  assert.equal(parseNftLink('https://t.me/nft/DurovsCap-123456789')?.num, 123456789);
});

test('parseNftLink: не NFT → null', () => {
  for (const bad of ['', 'hello', 'https://t.me/durov', 'https://t.me/nft/PlushPepe', 'https://t.me/nft/Plush-Pepe-1', 'PlushPepe-0', 'PlushPepe-01', 'PlushPepe-1234567890', 'https://evil.com/nft/PlushPepe-1', 'https://t.me/nft/<script>-1']) {
    assert.equal(parseNftLink(bad), null, bad);
  }
});

test('nftFragmentUrls и nftPrizeSlug', () => {
  assert.equal(nftFragmentUrls('PlushPepe', 1).json, 'https://nft.fragment.com/gift/plushpepe-1.json');
  assert.equal(nftFragmentUrls('PlushPepe', 1).webp, 'https://nft.fragment.com/gift/plushpepe-1.webp');
  assert.equal(nftPrizeSlug('PlushPepe', 7), 'nft_plushpepe_7');
});
