import { test } from 'node:test';
import assert from 'node:assert/strict';
import { giveawayShareLink, parseGiveawayStartParam } from '../dist/esm/index.js';

test('giveaway sharing targets the giveaway and preserves referrals and Mini App name', () => {
  const id = 'cmxt1234567890';
  const link = giveawayShareLink('https://t.me/freenft_app?startapp=ref_Kbsc96LC', id);
  assert.equal(link, 'https://t.me/freenft_app?startapp=gw_cmxt1234567890_ref_Kbsc96LC');
  assert.deepEqual(parseGiveawayStartParam(new URL(link).searchParams.get('startapp')), { id, refCode: 'Kbsc96LC' });
  assert.equal(giveawayShareLink('https://t.me/bot/app?startapp=ref_test', id), 'https://t.me/bot/app?startapp=gw_cmxt1234567890_ref_test');
  assert.deepEqual(parseGiveawayStartParam('gw_' + id), { id, refCode: null });
  assert.equal(parseGiveawayStartParam('ref_Kbsc96LC'), null);
});
