// Мастер розыгрыша в админ-боте: node --test apps/api/test/ (после `pnpm --filter @fw/api build`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parsePrizeText, parseEndInput, endFromDuration, draftToInput, missingFields, emptyDraft, fitsCallback, giveawayMediaType, DURATIONS } = require('../dist/bot/gw-wizard.js');

test('дата «ДД.ММ ЧЧ:ММ» читается по Москве', () => {
  const now = new Date('2026-03-10T09:00:00Z'); // 12:00 МСК
  const d = parseEndInput('15.03 18:30', now);
  assert.equal(d.toISOString(), '2026-03-15T15:30:00.000Z');
  assert.equal(parseEndInput('15.03.2027 00:00', now).toISOString(), '2027-03-14T21:00:00.000Z');
});

test('прошедшая дата без года переносится на следующий год', () => {
  const now = new Date('2026-03-10T09:00:00Z');
  assert.equal(parseEndInput('01.01 10:00', now).toISOString(), '2027-01-01T07:00:00.000Z');
});

test('неверные даты не принимаются', () => {
  const now = new Date('2026-03-10T09:00:00Z');
  for (const s of ['31.02 10:00', '10.13 10:00', '10.03 25:00', '10.03 10:60', 'завтра', '']) assert.equal(parseEndInput(s, now), null, s);
});

test('кнопки длительности', () => {
  const now = new Date('2026-03-10T09:00:00Z');
  assert.equal(endFromDuration('1h', now).getTime() - now.getTime(), 3600_000);
  assert.equal(endFromDuration('3d', now).getTime() - now.getTime(), 3 * 86400_000);
  assert.equal(endFromDuration('7y', now), null);
  for (const code of Object.keys(DURATIONS)) assert.ok(fitsCallback(`ab:gwe:${code}`));
});

test('черновик → данные для создания розыгрыша', () => {
  const d = { ...emptyDraft(), title: '<tg-emoji emoji-id="5400365459923049246">🎁</tg-emoji> Розыгрыш', html: 'Текст', mediaUrl: '/uploads/giveaways/a.jpg', mediaKind: 'PHOTO', prizeId: 'p1', winners: 3, spins: 5, endsAt: new Date(Date.now() + 3600_000).toISOString(), channels: [{ chatId: '@chan_name', title: 'Канал', link: null }] };
  assert.deepEqual(missingFields(d), []);
  const input = draftToInput(d);
  assert.equal(input.title, d.title, 'премиум-эмодзи в названии сохраняются');
  assert.equal(input.mediaType, 'IMAGE');
  assert.equal(input.finishMode, 'DATE');
  assert.deepEqual(input.prizes, [{ placeFrom: 1, placeTo: 3, prizeId: 'p1', coins: 0, customName: null, customEmojiId: null }]);
  assert.equal(input.conditions.spins, 5);
  assert.equal(input.conditions.channels.length, 1);
});

test('незаполненный черновик показывает, чего не хватает', () => {
  assert.deepEqual(missingFields(emptyDraft()), ['название', 'приз', 'время окончания']);
  assert.equal(giveawayMediaType('ANIMATION'), 'GIF');
  assert.equal(giveawayMediaType(null), null);
});

test('callback_data: лимит 64 байта', () => {
  assert.ok(fitsCallback('ab:gwp:' + 'c'.repeat(25)));
  assert.ok(!fitsCallback('ab:' + 'я'.repeat(40)));
});

test('giveaway schema accepts long title, description and custom prize name', async () => {
  const { GiveawayInputSchema } = require('../dist/giveaways/giveaways.service.js');
  const data = draftToInput({
    ...emptyDraft(),
    title: 'Название'.repeat(700),
    html: 'Описание'.repeat(1500),
    customName: 'Название приза'.repeat(100),
    endsAt: new Date(Date.now() + 3600000).toISOString(),
  });
  const parsed = GiveawayInputSchema.parse(data);
  assert.equal(parsed.title, data.title);
  assert.equal(parsed.description, data.description);
  assert.equal(parsed.prizes[0].customName, data.prizes[0].customName);
});

test('премиум-эмодзи приза сохраняется отдельно от названия и звёзд', () => {
  const id = '5400365459923049246';
  const entities = [{ type: 'custom_emoji', offset: 2, length: 2, custom_emoji_id: id }];
  const parsed = parsePrizeText('  🎁 Мишка', entities);
  assert.deepEqual(parsed, { label: 'Мишка', customEmojiId: id });
  assert.equal(parsePrizeText('  🎁 100', entities).label, '100');
  assert.equal(parsePrizeText('🎁 Мишка').label, '🎁 Мишка');
  for (const prize of [{ customName: parsed.label }, { coins: 100 }, { prizeId: 'bear' }]) {
    const input = draftToInput({ ...emptyDraft(), ...prize, customEmojiId: id });
    assert.equal(input.prizes[0].customEmojiId, id);
  }
});
