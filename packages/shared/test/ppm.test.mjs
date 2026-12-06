import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PPM_TOTAL,
  percentToPpm,
  formatPpm,
  sumIsComplete,
  WithdrawalStatus,
  isOneOf,
  assertOneOf,
} from '../dist/cjs/index.js';

test('percentToPpm', () => {
  assert.equal(percentToPpm(1), 10_000);
  assert.equal(percentToPpm(0.0001), 1);
  assert.equal(percentToPpm(100), PPM_TOTAL);
});

test('formatPpm', () => {
  assert.equal(formatPpm(10_000), '1%');
  assert.equal(formatPpm(16_000), '1.6%');
  assert.equal(formatPpm(5), '0.0005%');
  assert.equal(formatPpm(0), '0%');
});

test('sumIsComplete', () => {
  assert.equal(sumIsComplete([500_000, 499_999, 1]), true);
  assert.equal(sumIsComplete([500_000, 499_999]), false);
});

test('string enums validation', () => {
  assert.equal(isOneOf(WithdrawalStatus, 'SENT'), true);
  assert.equal(isOneOf(WithdrawalStatus, 'sent'), false);
  assert.throws(() => assertOneOf(WithdrawalStatus, 'NOPE', 'status'));
});

test('formatChance: проценты и «1 из N» без ppm', async () => {
  const { formatChance, percentToPpm, ppmToPercent } = await import('../dist/esm/index.js');
  assert.equal(formatChance(5000), '0,5% (≈1 из 200)');
  assert.equal(formatChance(10000), '1% (≈1 из 100)');
  assert.equal(formatChance(0), '0% (не выпадает)');
  assert.equal(formatChance(1_000_000), '100% (всегда)');
  assert.equal(formatChance(1), '0,0001% (≈1 из 1 000 000)');
  assert.equal(percentToPpm(1), 10000, 'ввод 1% сохраняется как 10000');
  assert.equal(ppmToPercent(10000), 1);
  assert.equal(ppmToPercent(percentToPpm(0.0005)), 0.0005);
});
