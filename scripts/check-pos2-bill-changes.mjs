import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkBillChanges({ db, call, adminCall, expect, cookie, adminCookie, main }) {
  const opened = (
    await expect(
      await call(
        '/bills',
        {
          key: randomUUID(),
          tableLabel: 'CORRECT-8',
          items: [{ itemId: main.id, quantity: 8 }],
          note: '',
        },
        cookie,
      ),
      201,
    )
  ).bill;
  const requestInput = {
    key: randomUUID(),
    version: opened.version,
    reason: 'Opened 8 guests but actually 7',
  };
  const requested = await expect(
    await call(`/bills/${opened.id}/change-requests`, requestInput, cookie),
    201,
  );
  assert.equal(
    (await expect(await call(`/bills/${opened.id}/change-requests`, requestInput, cookie), 201))
      .change.id,
    requested.change.id,
  );
  let detail = await expect(await call(`/bills/${opened.id}`, undefined, cookie), 200);
  await expect(
    await call(
      `/bills/${opened.id}/pay`,
      {
        key: randomUUID(),
        version: detail.bill.version,
        method: 'CASH',
        receivedSatang: opened.totalSatang,
      },
      cookie,
    ),
    409,
  );
  await expect(
    await call(
      `/bills/${opened.id}/change-requests`,
      { ...requestInput, key: randomUUID(), version: detail.bill.version },
      cookie,
    ),
    409,
  );
  const input = {
    key: randomUUID(),
    version: detail.bill.version,
    quantities: [7],
    reason: 'Confirmed seven guests at table',
    settlement: 'NONE',
  };
  await expect(
    await adminCall(`/pos2/bill-changes/${requested.change.id}/resolve`, input, cookie),
    401,
  );
  await expect(
    await adminCall(
      `/pos2/bill-changes/${requested.change.id}/resolve`,
      { ...input, version: 999 },
      adminCookie,
    ),
    409,
  );
  const fixed = await expect(
    await adminCall(`/pos2/bill-changes/${requested.change.id}/resolve`, input, adminCookie),
    200,
  );
  assert.equal(fixed.bill.items[0].quantity, 7);
  assert.equal(fixed.bill.items[0].priceSatang, opened.items[0].priceSatang);
  assert.equal(fixed.bill.totalSatang, opened.items[0].priceSatang * 7);
  assert.equal(
    (
      await expect(
        await adminCall(`/pos2/bill-changes/${requested.change.id}/resolve`, input, adminCookie),
        200,
      )
    ).bill.version,
    fixed.bill.version,
  );
  const paid = (
    await expect(
      await call(
        `/bills/${opened.id}/pay`,
        {
          key: randomUUID(),
          version: fixed.bill.version,
          method: 'TRANSFER',
          receivedSatang: fixed.bill.totalSatang,
        },
        cookie,
      ),
      200,
    )
  ).bill;
  const paidRequest = await expect(
    await call(
      `/bills/${paid.id}/change-requests`,
      {
        key: randomUUID(),
        version: paid.version,
        reason: 'One guest was charged incorrectly after payment',
      },
      cookie,
    ),
    201,
  );
  detail = await expect(await call(`/bills/${paid.id}`, undefined, cookie), 200);
  const refund = {
    key: randomUUID(),
    version: detail.bill.version,
    quantities: [6],
    reason: 'Refunded one guest via transfer',
    settlement: 'NONE',
  };
  await expect(
    await adminCall(`/pos2/bill-changes/${paidRequest.change.id}/resolve`, refund, adminCookie),
    400,
  );
  const refunded = await expect(
    await adminCall(
      `/pos2/bill-changes/${paidRequest.change.id}/resolve`,
      { ...refund, settlement: 'TRANSFER' },
      adminCookie,
    ),
    200,
  );
  assert.equal(refunded.change.differenceSatang, -opened.items[0].priceSatang);
  assert.equal(refunded.bill.status, 'PAID');
  assert.equal(refunded.bill.activeTable, null);
  for (const key of ['paidAt', 'paymentMethod', 'transferSatang', 'receivedSatang', 'changeSatang'])
    assert.deepEqual(refunded.bill[key], paid[key]);
  detail = await expect(await call(`/bills/${paid.id}`, undefined, cookie), 200);
  assert.equal(detail.bill.adjustments.length, 1);
  const increase = await expect(
    await call(
      `/bills/${paid.id}/change-requests`,
      {
        key: randomUUID(),
        version: detail.bill.version,
        reason: 'Collect additional guest payment',
      },
      cookie,
    ),
    201,
  );
  const increased = await expect(
    await adminCall(
      `/pos2/bill-changes/${increase.change.id}/resolve`,
      {
        key: randomUUID(),
        version: detail.bill.version + 1,
        quantities: [7],
        reason: 'Collected additional guest in cash',
        settlement: 'CASH',
      },
      adminCookie,
    ),
    200,
  );
  assert.equal(increased.change.differenceSatang, opened.items[0].priceSatang);
  assert.equal(
    await db.auditLog.count({
      where: { action: 'POS2_BILL_CORRECTED', details: { path: ['billId'], equals: paid.id } },
    }),
    3,
  );
  const raceBill = (
    await expect(
      await call(
        '/bills',
        {
          key: randomUUID(),
          tableLabel: 'CORRECT-RACE',
          items: [{ itemId: main.id, quantity: 8 }],
          note: '',
        },
        cookie,
      ),
      201,
    )
  ).bill;
  const race = await Promise.all([
    call(
      `/bills/${raceBill.id}/change-requests`,
      { key: randomUUID(), version: raceBill.version, reason: 'Concurrent correction request' },
      cookie,
    ),
    call(
      `/bills/${raceBill.id}/pay`,
      {
        key: randomUUID(),
        version: raceBill.version,
        method: 'CASH',
        receivedSatang: raceBill.totalSatang,
      },
      cookie,
    ),
  ]);
  const statuses = race.map((response) => response.status);
  assert.ok(
    (statuses[0] === 201 && statuses[1] === 409) || (statuses[0] === 409 && statuses[1] === 200),
    JSON.stringify(statuses),
  );
  console.log(
    'PASS POS2 bill corrections: admin-only, pending payment lock, original prices, paid refund/collection audit, replay and payment race.',
  );
}
