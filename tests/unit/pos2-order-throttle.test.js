import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { checkCustomerOrderThrottle } from '../../src/pos2/order-throttle.js';
import { addItems } from '../../src/pos2/service.js';
import { digest } from '../../src/shared/security.js';

test('customer orders enforce a five-second gap and rolling twelve-per-minute table quota', () => {
  const now = new Date('2026-12-29T00:00:00Z');
  assert.doesNotThrow(() => checkCustomerOrderThrottle([], now));
  assert.throws(() => checkCustomerOrderThrottle([{ createdAt: new Date(+now - 1000) }], now), {
    status: 429,
    retryAfter: 4,
  });
  assert.doesNotThrow(() =>
    checkCustomerOrderThrottle([{ createdAt: new Date(+now - 5000) }], now),
  );
  const tickets = Array.from({ length: 12 }, (_, i) => ({
    createdAt: new Date(+now - 6000 - i * 1000),
  }));
  assert.throws(() => checkCustomerOrderThrottle(tickets, now), { status: 429, retryAfter: 43 });
  assert.doesNotThrow(() => checkCustomerOrderThrottle(tickets, new Date(+now + 43000)));
});

test('an acknowledged customer operation replays without checking throttle or creating food again', async () => {
  const id = randomUUID(),
    actor = `customer:${id}`;
  const input = {
    key: randomUUID(),
    version: 0,
    items: [{ itemId: randomUUID(), quantity: 1 }],
    note: '',
  };
  const result = { bill: { id }, ticket: { id: randomUUID() } };
  const db = {
    pos2Operation: {
      findUnique: async () => ({
        requestHash: digest(JSON.stringify({ actor, type: `ADD:${id}`, input })),
        result,
      }),
    },
  };
  assert.equal(await addItems(db, actor, id, input, true), result);
});

test('a new customer operation checks recent persisted orders before writes', async () => {
  const id = randomUUID();
  let query;
  const tx = {
    pos2Bill: { findUnique: async () => ({ id, status: 'OPEN', version: 0 }) },
    pos2KitchenTicket: {
      findMany: async (input) => {
        query = input;
        return [{ createdAt: new Date() }];
      },
    },
  };
  const db = {
    pos2Operation: { findUnique: async () => null },
    $transaction: async (work) => work(tx),
  };
  await assert.rejects(
    addItems(
      db,
      `customer:${id}`,
      id,
      { key: randomUUID(), version: 0, items: [{ itemId: randomUUID(), quantity: 1 }] },
      true,
    ),
    { status: 429 },
  );
  assert.equal(query.where.billId, id);
  assert.equal(query.where.createdBy, `customer:${id}`);
  assert.equal(query.take, 12);
});
