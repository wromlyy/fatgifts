import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WithdrawalService } from '../dist/gifts/withdrawal.service.js';

function fixture(prize = { type: 'NFT', nftSlug: null }) {
  const row = { id: 'w', userId: 'u', inventoryItemId: 'i', status: 'PENDING', requiresManual: true, handledBy: null, attempts: 0, prize };
  const item = { status: 'WITHDRAWING' };
  const dispatch = [];
  const events = [];
  const db = {
    withdrawalRequest: {
      findUnique: async () => ({ ...row }),
      updateMany: async ({ where, data }) => {
        if (!Object.entries(where).every(([key, value]) => row[key] === value)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    inventoryItem: {
      updateMany: async ({ where, data }) => {
        if (where.status !== item.status) return { count: 0 };
        Object.assign(item, data);
        return { count: 1 };
      },
    },
    giftDispatch: { create: async ({ data }) => dispatch.push(data) },
    $transaction: (fn) => fn(db),
  };
  const svc = new WithdrawalService(db, { get: async () => ({ autoEnabled: true, senderMode: 'USERBOT' }) }, null, null, { emit: (...args) => events.push(args) }, null);
  return { svc, row, item, dispatch, events };
}

test('manual NFT can be accepted, then marked sent by the accepting admin only', async () => {
  const { svc, row, item, dispatch, events } = fixture();
  assert.equal(await svc.completeManualReview('w', 'a'), false);
  assert.equal(await svc.approveReview('w', 'a'), 'manual');
  assert.equal(await svc.approveReview('w', 'b'), false);
  assert.equal(await svc.completeManualReview('w', 'b'), false);
  assert.equal(await svc.completeManualReview('w', 'a'), true);
  assert.equal(await svc.completeManualReview('w', 'a'), false);
  assert.equal(row.status, 'SENT');
  assert.equal(item.status, 'WITHDRAWN');
  assert.equal(dispatch.length, 1);
  assert.equal(events[0][1].status, 'SENT');
});

test('declining an accepted NFT restores it to inventory once', async () => {
  const { svc, item, row } = fixture();
  await svc.approveReview('w', 'a');
  assert.equal(await svc.returnToInventory('w', 'REJECTED', { handledBy: 'b' }, true), null);
  assert.ok(await svc.returnToInventory('w', 'REJECTED', { handledBy: 'a' }, true));
  assert.equal(row.status, 'REJECTED');
  assert.equal(item.status, 'OWNED');
  assert.equal(await svc.completeManualReview('w', 'a'), false);
});

test('ordinary gift approval releases the item to the normal queue', async () => {
  const { svc, row } = fixture({ type: 'REAL', telegramGiftId: '123' });
  assert.equal(await svc.approveReview('w', 'a'), 'queued');
  assert.equal(row.requiresManual, false);
  assert.equal(await svc.completeManualReview('w', 'a'), false);
});
