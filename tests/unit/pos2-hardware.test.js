import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { printInput } from '../../src/pos2/hardware.js';

test('POS2 print claims require a bill for receipts and reject raw device bytes', () => {
  const key = randomUUID(),
    billId = randomUUID();
  assert.equal(printInput.safeParse({ key, kind: 'BILL', billId }).success, true);
  assert.equal(printInput.safeParse({ key, kind: 'ENTRY', billId }).success, true);
  assert.equal(printInput.safeParse({ key, kind: 'RECEIPT', billId }).success, true);
  assert.equal(printInput.safeParse({ key, kind: 'TEST' }).success, true);
  for (const body of [
    { key, kind: 'BILL' },
    { key, kind: 'TEST', billId },
    { key, kind: 'BILL', billId, base64: 'raw-bytes' },
    { key, kind: 'DRAWER' },
    { key: 'bad-key', kind: 'TEST' },
  ])
    assert.equal(printInput.safeParse(body).success, false);
});
