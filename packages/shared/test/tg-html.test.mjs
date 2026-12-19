import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTgHtml, sanitizeTgHtml, tgTextLength, tgEmojiIds, legacyToTgHtml, parseEmojiInput, toTgHtml } from '../dist/esm/index.js';

test('telegram html: все теги Telegram сохраняются, лишнее вычищается', () => {
  const src = '<b>Жирный</b> <i>курсив</i> <u>подч</u> <s>зач</s> <tg-spoiler>спойлер</tg-spoiler> <a href="https://t.me/x">ссылка</a> <code>код</code> <blockquote>цитата</blockquote>';
  assert.equal(sanitizeTgHtml(src), src);
  assert.equal(sanitizeTgHtml('<script>alert(1)</script><b onclick="x">ok</b>'), 'alert(1)<b>ok</b>');
  assert.equal(sanitizeTgHtml('<a href="javascript:alert(1)">клик</a>'), 'клик');
  assert.equal(sanitizeTgHtml('<span class="tg-spoiler">тайна</span>'), '<tg-spoiler>тайна</tg-spoiler>');
  assert.equal(sanitizeTgHtml('строка<br>вторая<div>третья</div>'), 'строка\nвторая\nтретья');
  assert.equal(sanitizeTgHtml('<div>a</div><div><br></div><div>b</div>'), 'a\n\nb');
  assert.equal(sanitizeTgHtml('a < b & c'), 'a &lt; b &amp; c');
});

test('telegram html: премиум-эмодзи и замена на обычный при отправке без прав', () => {
  const src = 'Приз <tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji>!';
  assert.equal(sanitizeTgHtml(src), src);
  assert.equal(sanitizeTgHtml(src, { customEmoji: false }), 'Приз 🎁!');
  assert.deepEqual(tgEmojiIds(src), ['5400365459923049246']);
  assert.equal(tgTextLength(src), 'Приз 🎁!'.length);
  assert.equal(sanitizeTgHtml('<tg-emoji emoji-id="abc">🎁</tg-emoji>'), '🎁', 'некорректный ID — остаётся обычный эмодзи');
});

test('telegram html: незакрытые теги и вложенность', () => {
  const nodes = parseTgHtml('<b>жир <i>и курсив</b> дальше');
  assert.equal(toTgHtml(nodes), '<b>жир <i>и курсив</i></b> дальше');
});

test('старая разметка описаний переводится в Telegram HTML', () => {
  assert.equal(legacyToTgHtml('**Привет** ||тайна|| <тег>'), '<b>Привет</b> <tg-spoiler>тайна</tg-spoiler> &lt;тег&gt;');
  assert.equal(legacyToTgHtml('<b>уже html</b>'), '<b>уже html</b>');
});

test('ввод эмодзи: ссылки на паки, <tg-emoji> и голые ID', () => {
  const r = parseEmojiInput('https://t.me/addemoji/RestrictedEmoji и t.me/addemoji/Cats_pack, <tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji> 5368324170671202286');
  assert.deepEqual(r.packs, ['RestrictedEmoji', 'Cats_pack']);
  assert.deepEqual(r.ids.sort(), ['5368324170671202286', '5400365459923049246']);
});

test('сообщение Telegram с entities → Telegram HTML (премиум-эмодзи, вложенность, ссылки)', async () => {
  const { entitiesToTgHtml } = await import('../dist/esm/index.js');
  const text = '🎁 Розыгрыш! Жми тут';
  const html = entitiesToTgHtml(text, [
    { type: 'custom_emoji', offset: 0, length: 2, custom_emoji_id: '5400365459923049246' },
    { type: 'bold', offset: 3, length: 9 },
    { type: 'italic', offset: 3, length: 8 },
    { type: 'text_link', offset: 13, length: 7, url: 'https://t.me/x' },
  ]);
  assert.equal(html, '<tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji> <b><i>Розыгрыш</i>!</b> <a href="https://t.me/x">Жми тут</a>');
  assert.equal(entitiesToTgHtml('a<b>', []), 'a&lt;b&gt;');
});

test('премиум-эмодзи: entities → Telegram HTML → entities без потерь', async () => {
  const { entitiesToTgHtml, tgHtmlToEntities } = await import('../dist/esm/index.js');
  const text = '🎁 Розыгрыш! Жми тут 🔥';
  const entities = [
    { type: 'custom_emoji', offset: 0, length: 2, custom_emoji_id: '5400365459923049246' },
    { type: 'bold', offset: 3, length: 9 },
    { type: 'italic', offset: 3, length: 8 },
    { type: 'text_link', offset: 13, length: 7, url: 'https://t.me/x' },
    { type: 'custom_emoji', offset: 21, length: 2, custom_emoji_id: '5368324170671202286' },
  ];
  const html = entitiesToTgHtml(text, entities);
  assert.ok(html.includes('<tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji>'));
  assert.ok(html.includes('<tg-emoji emoji-id="5368324170671202286">🔥</tg-emoji>'));
  const back = tgHtmlToEntities(html);
  assert.equal(back.text, text);
  assert.deepEqual(back.entities, entities);
  assert.equal(entitiesToTgHtml(back.text, back.entities), html, 'второй круг даёт тот же HTML');
});

test('long Telegram HTML splits with complete emoji, balanced tags, and preserved text', async () => {
  const { splitTgHtml, tgHtmlToEntities } = await import('../dist/esm/index.js');
  const html = '<b>' + 'а'.repeat(4095) + '<tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji> конец &amp; ' + 'б'.repeat(4500) + '</b>';
  const parts = splitTgHtml(html);
  assert.equal(parts.length, 3);
  assert.ok(parts.every((part) => tgTextLength(part) <= 4096));
  assert.ok(parts.every((part) => part.startsWith('<b>') && part.endsWith('</b>')));
  assert.equal(parts.map((part) => tgHtmlToEntities(part).text).join(''), tgHtmlToEntities(html).text);
  assert.deepEqual(parts.flatMap(tgEmojiIds), ['5400365459923049246']);
});
