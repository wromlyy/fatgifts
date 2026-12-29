import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitTitle, storySvg } from '../dist/system/story.js';

test('Картинка для сторис: название рисуется контурами, разметка из него не попадает в SVG', () => {
  const svg = storySvg({ name: 'Приз <script>"&', appName: 'Колесо', link: 't.me/bot', image: null, season: null });
  assert.match(svg, /^<svg [^>]+width="1080" height="1920"/);
  assert.ok(!svg.includes('<script'));
  assert.ok(!svg.includes('NaN') && !svg.includes('undefined'));
});

test('Название из одних эмодзи не ломает картинку, длинное делится на две строки', () => {
  assert.ok(!storySvg({ name: '🎁🎁', appName: '🎡', link: 't.me/bot', image: Buffer.from('x'), season: null }).includes('NaN'));
  assert.equal(splitTitle('Мишка').length, 1);
  assert.equal(splitTitle('Очень длинное название редкого подарка').length, 2);
});
