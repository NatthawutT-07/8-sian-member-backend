import test from 'node:test';
import assert from 'node:assert/strict';
import { cancellationInput, subtractCancelledItems } from '../../src/pos2/cancellations.js';

const line = { itemId: 'food', name: 'Food', kind: 'ADDON', priceSatang: 5900, quantity: 2 };
test('cancellation removes billed quantities at historical prices and leaves pending QR amounts untouched', () => {
  const original = [line, { ...line, priceSatang: 6900, quantity: 1 }];
  assert.deepEqual(subtractCancelledItems(original, [{ ...line, quantity: 1 }]), [
    { ...line, quantity: 1 },
    original[1],
  ]);
  assert.deepEqual(subtractCancelledItems(original, [{ ...line, billingPending: true }]), original);
  assert.equal(original[0].quantity, 2);
  assert.throws(() => subtractCancelledItems(original, [{ ...line, quantity: 3 }]), {
    status: 409,
  });
  assert.throws(() => subtractCancelledItems(original, [{ ...line, priceSatang: 1 }]), {
    status: 409,
  });
});
test('cancellation requires reason, scope, current version, unique valid indexes and no client prices', () => {
  const input = {
    key: '20000000-0000-4000-8000-000000000001',
    version: 0,
    scope: 'TICKET',
    reason: 'ของหมด',
  };
  assert.equal(cancellationInput.safeParse(input).success, true);
  for (const extra of [
    { reason: ' ' },
    { reason: 'x'.repeat(501) },
    { version: -1 },
    { scope: 'ITEMS', indexes: [] },
    { scope: 'ITEMS', indexes: [0, 0] },
    { scope: 'ITEMS', indexes: [-1] },
    { totalSatang: 0 },
    { scope: 'UNKNOWN' },
  ]) {
    assert.equal(cancellationInput.safeParse({ ...input, ...extra }).success, false);
  }
  assert.equal(
    cancellationInput.safeParse({ ...input, scope: 'ITEMS', indexes: [0] }).success,
    true,
  );
});
