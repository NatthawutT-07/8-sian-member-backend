import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, reportRange, requireShift, mountShifts } from '../../src/pos2/reports.js';

test('reports reconcile original mixed payments and signed cash/transfer corrections', () => {
  assert.deepEqual(summarize([
    { paidTotalSatang: 10000, totalSatang: 8000, transferSatang: 3000 },
    { paidTotalSatang: null, totalSatang: 5000, transferSatang: 5000 },
  ], [
    { settlement: 'CASH', differenceSatang: -2000 },
    { settlement: 'TRANSFER', differenceSatang: 1000 },
    { settlement: 'NONE', differenceSatang: 500 },
  ]), { count: 2, totalSatang: 14000, cashSatang: 5000, transferSatang: 9000, adjustmentSatang: -1000 });
});

test('date filters use inclusive Bangkok days and reject invalid/unbounded input', () => {
  const range = reportRange('2026-12-28', '2026-12-28');
  assert.equal(range.gte.toISOString(), '2026-12-27T17:00:00.000Z');
  assert.equal(range.lt.toISOString(), '2026-12-28T17:00:00.000Z');
  for (const dates of [['2026-02-30', '2026-03-01'], ['2026-99-01', '2026-99-01'], ['2026-12-28', '2026-12-27'], ['2024-01-01', '2026-01-01'], [undefined, undefined]]) {
    assert.throws(() => reportRange(...dates), { status: 400 });
  }
});

test('sales require an active shift and touch its row for concurrent close protection', async () => {
  await assert.rejects(requireShift({ pos2Shift: { findUnique: async () => null } }), { status: 409 });
  let touched;
  const shift = { id: 'shift' };
  assert.equal(await requireShift({ pos2Shift: { findUnique: async () => shift, update: async input => { touched = input; } } }), shift);
  assert.deepEqual(touched, { where: { id: 'shift' }, data: { version: { increment: 1 } } });
});

test('closing blocks open bills and snapshots counted cash against opening cash plus net settlements', async () => {
  const routes = new Map();
  let saved;
  let openCount = 1;
  const shift = { id: '11111111-1111-4111-8111-111111111111', openingCashSatang: 2000 };
  const db = {
    pos2Operation: { findUnique: async () => null, create: async () => ({}) },
    pos2Shift: { findUnique: async () => shift, update: async ({ data }) => { if (data.closedAt) saved = data; return { ...shift, ...data }; } },
    pos2Bill: { count: async () => openCount, findMany: async () => [{ totalSatang: 10000, paidTotalSatang: 10000, transferSatang: 4000 }] },
    pos2BillChange: { findMany: async () => [{ settlement: 'CASH', differenceSatang: -1000 }] },
    $transaction: async work => work(db),
  };
  mountShifts({ get() {}, post: (path, handler) => routes.set(path, handler) }, db, fn => fn, (schema, body) => schema.parse(body));
  const req = { pos2User: { id: 'staff' }, body: { key: '22222222-2222-4222-8222-222222222222', shiftId: shift.id, countedCashSatang: 6500, note: 'short' } };
  await assert.rejects(routes.get('/shift/close')(req, { json() {} }), { status: 409 });
  assert.equal(saved, undefined);
  openCount = 0;
  await routes.get('/shift/close')(req, { json() {} });
  assert.equal(saved.expectedCashSatang, 7000);
  assert.equal(saved.cashDifferenceSatang, -500);
  assert.equal(saved.activeSlot, null);
  assert.equal(saved.summary.totalSatang, 9000);
});
