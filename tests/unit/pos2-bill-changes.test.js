import test from 'node:test';
import assert from 'node:assert/strict';
import {
  correctedItems,
  requestChangeInput,
  resolveChangeInput,
} from '../../src/pos2/bill-changes.js';

test('bill correction preserves historical prices and food lines while changing package guests', () => {
  const items = [
    { itemId: 'main', kind: 'MAIN', name: 'Package', priceSatang: 19900, quantity: 8 },
    { itemId: 'free', kind: 'ADDON', priceSatang: 0, quantity: 3 },
  ];
  const corrected = correctedItems(items, [7, 3]);
  assert.equal(corrected[0].quantity, 7);
  assert.equal(corrected[0].priceSatang, 19900);
  assert.deepEqual(corrected[1], items[1]);
  assert.equal(items[0].quantity, 8);
  assert.throws(() => correctedItems(items, [7, 2]), { status: 400 });
  assert.throws(() => correctedItems(items, [0, 3]), { status: 400 });
  assert.throws(() => correctedItems(items, [7]), { status: 409 });
});

test('bill correction input rejects client-supplied prices, payment totals and settlement spoofing', () => {
  const input = {
    key: '20000000-0000-4000-8000-000000000001',
    version: 0,
    reason: 'Seven guests confirmed',
  };
  assert.equal(requestChangeInput.safeParse(input).success, true);
  assert.equal(requestChangeInput.safeParse({ ...input, totalSatang: 1 }).success, false);
  const correction = { ...input, quantities: [7], settlement: 'NONE' };
  assert.equal(resolveChangeInput.safeParse(correction).success, true);
  for (const extra of [
    { priceSatang: 1 },
    { quantities: [-1] },
    { quantities: [1.5] },
    { settlement: 'MIXED' },
  ])
    assert.equal(resolveChangeInput.safeParse({ ...correction, ...extra }).success, false);
});
