import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, SEASON_ICONS, SEASON_IDS, SEASONS, seasonOf } from '../dist/esm/index.js';

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test('По умолчанию ни одна тема не включена', () => {
  assert.equal(DEFAULT_SETTINGS.season.active, 'none');
  for (const id of ['none', '', null, undefined, 'constructor', 'zzz']) assert.equal(seasonOf(id), null);
});

test('Темы полные, белый текст читается на основном цвете и карточках', () => {
  for (const id of SEASON_IDS) {
    const s = SEASONS[id];
    assert.equal(s.id, id);
    for (const i of [...s.icons, s.particle.icon]) assert.ok(SEASON_ICONS[i], `${id}: ${i}`);
    for (const t of s.tones) {
      assert.ok(contrast('#ffffff', t.b) >= 4.5, `${id} ${t.b} ${contrast('#ffffff', t.b).toFixed(2)}`);
      assert.ok(contrast(t.soft, t.card) >= 4.5, `${id} soft ${contrast(t.soft, t.card).toFixed(2)}`);
    }
  }
});
