// Публикация розыгрыша с NFT: node --test apps/api/test/ (после сборки api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { MessagingService } = require('../dist/system/messaging.service.js');
const { NftRenderService } = require('../dist/gifts/nft-render.service.js');

function mockTelegram() {
  const calls = [];
  let id = 100;
  const raw = {
    async sendAnimation(p) { calls.push({ m: 'sendAnimation', p }); return { message_id: ++id, animation: { file_id: 'ANIM_FILE_ID_1234567890' } }; },
    async sendPhoto(p) { calls.push({ m: 'sendPhoto', p }); return { message_id: ++id, photo: [{ file_id: 'PHOTO_FILE_ID' }] }; },
    async sendVideo(p) { calls.push({ m: 'sendVideo', p }); return { message_id: ++id, video: { file_id: 'VIDEO_FILE_ID' } }; },
    async sendMessage(p) { calls.push({ m: 'sendMessage', p }); return { message_id: ++id }; },
  };
  return { calls, telegram: { enabled: true, env: { DATA_DIR: '/nonexistent' }, raw, webAppUrl: (u) => `https://example.com${u}` } };
}

test('GIF с коротким текстом: одна анимация с подписью и file_id', async () => {
  const { calls, telegram } = mockTelegram();
  const s = new MessagingService(telegram, {});
  const r = await s.send(1, { html: '<b>Розыгрыш</b>', mediaUrl: '/uploads/nft/plushpepe-1.mp4', mediaType: 'ANIMATION', width: 720, height: 720 });
  assert.equal(r.ok, true);
  assert.equal(r.fileId, 'ANIM_FILE_ID_1234567890');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].m, 'sendAnimation');
  assert.equal(calls[0].p.width, 720);
  assert.equal(calls[0].p.caption, '<b>Розыгрыш</b>');
});

test('Подпись длиннее 1024: анимация с коротким названием + полный текст отдельным сообщением', async () => {
  const { calls, telegram } = mockTelegram();
  const s = new MessagingService(telegram, {});
  const long = 'а'.repeat(1500);
  const r = await s.send(1, { html: long, mediaUrl: 'ANIM_FILE_ID_1234567890', mediaType: 'ANIMATION', shortCaption: '<b>Приз</b>', replyMarkup: { inline_keyboard: [[{ text: 'Участвовать', url: 'https://t.me/x' }]] } });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.map((c) => c.m), ['sendAnimation', 'sendMessage']);
  assert.equal(calls[0].p.caption, '<b>Приз</b>');
  assert.equal(calls[1].p.text.length, 1500);
  assert.ok(calls[1].p.reply_markup, 'кнопки у полного текста');
  assert.equal(r.fileId, 'ANIM_FILE_ID_1234567890');
});

test('Поля розыгрыша: mp4 → GIF, без mp4 → IMAGE с картинкой', () => {
  const base = { slug: 'PlushPepe', num: 1, mp4Url: '/uploads/nft/plushpepe-1.mp4', posterUrl: '/uploads/nft/plushpepe-1.jpg', lottieUrl: '/uploads/nft/plushpepe-1.json', attrs: { title: 'Plush Pepe', num: 1, model: null, backdrop: null, symbol: null, issued: null } };
  const ok = NftRenderService.giveawayFields(base);
  assert.equal(ok.mediaType, 'GIF');
  assert.equal(ok.mediaUrl, base.mp4Url);
  assert.equal(ok.nftSlug, 'PlushPepe');
  const fb = NftRenderService.giveawayFields({ ...base, mp4Url: null });
  assert.equal(fb.mediaType, 'IMAGE');
  assert.equal(fb.mediaUrl, base.posterUrl);
});

test('long announcement sends all text in multiple messages and keeps buttons on the last', async () => {
  const { tgTextLength, tgHtmlToEntities } = require('@fw/shared');
  const { calls, telegram } = mockTelegram();
  const service = new MessagingService(telegram, {});
  const html = '<b>' + 'Т'.repeat(10000) + '</b>';
  const result = await service.send(1, {
    html, mediaUrl: 'ANIM_FILE_ID_1234567890', mediaType: 'ANIMATION',
    replyMarkup: { inline_keyboard: [[{ text: 'Участвовать', url: 'https://t.me/bot?startapp=gw_test' }]] },
  });
  assert.equal(result.ok, true);
  const messages = calls.filter((c) => c.m === 'sendMessage');
  assert.equal(messages.length, 3);
  assert.ok(messages.every((c) => tgTextLength(c.p.text) <= 4096));
  assert.equal(messages.map((c) => tgHtmlToEntities(c.p.text).text).join(''), 'Т'.repeat(10000));
  assert.equal(messages[0].p.reply_markup, undefined);
  assert.ok(messages.at(-1).p.reply_markup);
});
