import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function checkKitchenCancellations({
  db,
  call,
  adminCall,
  expect,
  cookie,
  chefCookie,
  adminCookie,
  main,
}) {
  const shortcuts = await expect(await call('/kitchen/reasons', undefined, chefCookie), 200);
  assert.ok(shortcuts.reasons.some((reason) => reason.name === 'ของหมด'));
  await expect(
    await call('/cancellation-reasons', { name: 'forbidden', active: true }, chefCookie),
    403,
  );
  await expect(await adminCall('/pos2/cancellations', undefined, chefCookie), 401);
  const shortcut = (
    await expect(
      await adminCall(
        '/pos2/cancellation-reasons',
        {
          name: 'วัตถุดิบหมดระหว่างวัน',
          active: true,
        },
        adminCookie,
      ),
      201,
    )
  ).reason;
  await expect(
    await adminCall(
      `/pos2/cancellation-reasons/${shortcut.id}`,
      {
        name: shortcut.name,
        active: false,
      },
      adminCookie,
      'PUT',
    ),
    200,
  );
  assert.ok(
    !(await expect(await call('/kitchen/reasons', undefined, chefCookie), 200)).reasons.some(
      (r) => r.id === shortcut.id,
    ),
  );

  const category = (
    await expect(
      await adminCall(
        '/pos2/categories',
        {
          name: 'Cancel QA',
          billingMode: 'PAID',
          active: true,
          sortOrder: 99,
        },
        adminCookie,
      ),
      201,
    )
  ).category;
  const food = [];
  for (const [name, priceSatang] of [
    ['Cancel A', 1200],
    ['Cancel B', 700],
  ]) {
    food.push(
      (
        await expect(
          await adminCall(
            '/pos2/catalog',
            {
              name,
              kind: 'ADDON',
              priceSatang,
              categoryId: category.id,
              active: true,
              sortOrder: 99,
            },
            adminCookie,
          ),
          201,
        )
      ).item,
    );
  }
  async function open(tableLabel) {
    return expect(
      await call(
        '/bills',
        {
          key: randomUUID(),
          tableLabel,
          items: [
            { itemId: main.id, quantity: 1 },
            { itemId: food[0].id, quantity: 2 },
            { itemId: food[1].id, quantity: 1 },
          ],
          note: '',
        },
        cookie,
      ),
      201,
    );
  }
  const opened = await open('CANCEL-QA');
  const input = {
    key: randomUUID(),
    version: opened.bill.version,
    scope: 'ITEMS',
    indexes: [0],
    reason: 'ของหมด',
  };
  await expect(
    await call(`/kitchen/${opened.ticket.id}/cancel`, { ...input, reason: ' ' }, chefCookie),
    400,
  );
  const cancelled = await expect(
    await call(`/kitchen/${opened.ticket.id}/cancel`, input, chefCookie),
    200,
  );
  assert.equal(cancelled.bill.totalSatang, opened.bill.totalSatang - 2400);
  assert.equal(
    (await db.pos2KitchenTicket.findUnique({ where: { id: opened.ticket.id } })).items.length,
    1,
  );
  const retry = await expect(
    await call(`/kitchen/${opened.ticket.id}/cancel`, input, chefCookie),
    200,
  );
  assert.equal(retry.cancellation.id, cancelled.cancellation.id);
  await expect(
    await call(
      `/kitchen/${opened.ticket.id}/cancel`,
      { ...input, reason: 'different' },
      chefCookie,
    ),
    409,
  );
  await expect(
    await call(`/kitchen/${opened.ticket.id}/cancel`, { ...input, key: randomUUID() }, chefCookie),
    409,
  );

  const remaining = await expect(
    await call(
      `/kitchen/${opened.ticket.id}/cancel`,
      {
        key: randomUUID(),
        version: cancelled.bill.version,
        scope: 'TICKET',
        reason: 'ลูกค้ายกเลิก',
      },
      chefCookie,
    ),
    200,
  );
  assert.equal(remaining.bill.totalSatang, opened.bill.totalSatang - 3100);
  const qr = await expect(
    await call(`/order/${remaining.bill.orderToken}/items`, {
      key: randomUUID(),
      version: remaining.bill.version,
      items: [{ itemId: food[0].id, quantity: 1 }],
    }),
    200,
  );
  const qrTicket = await db.pos2KitchenTicket.findFirst({
    where: { billId: opened.bill.id, status: 'NEW' },
  });
  assert.equal(qrTicket.items[0].billingPending, true);
  const noCharge = await expect(
    await call(
      `/kitchen/${qrTicket.id}/cancel`,
      {
        key: randomUUID(),
        version: qr.bill.version,
        scope: 'TICKET',
        reason: 'ของหมด',
      },
      chefCookie,
    ),
    200,
  );
  assert.equal(noCharge.bill.totalSatang, remaining.bill.totalSatang);
  const paid = await expect(
    await call(
      `/bills/${opened.bill.id}/pay`,
      {
        key: randomUUID(),
        version: noCharge.bill.version,
        method: 'CASH',
        receivedSatang: noCharge.bill.totalSatang,
      },
      cookie,
    ),
    200,
  );
  assert.equal(paid.bill.status, 'PAID');

  const full = await open('CANCEL-FULL-QA');
  await expect(
    await call(`/kitchen/${full.ticket.id}`, { status: 'PREPARING' }, chefCookie, 'PATCH'),
    200,
  );
  await expect(
    await call(`/kitchen/${full.ticket.id}`, { status: 'DONE' }, chefCookie, 'PATCH'),
    200,
  );
  const extra = await expect(
    await call(`/order/${full.bill.orderToken}/items`, {
      key: randomUUID(),
      version: full.bill.version,
      items: [{ itemId: food[0].id, quantity: 1 }],
    }),
    200,
  );
  const activeTicket = await db.pos2KitchenTicket.findFirst({
    where: { billId: full.bill.id, status: 'NEW' },
  });
  await expect(
    await call(
      `/bills/${full.bill.id}/change-requests`,
      {
        key: randomUUID(),
        version: extra.bill.version,
        reason: 'รอแก้จำนวนคน',
      },
      cookie,
    ),
    201,
  );
  const latest = (await expect(await call(`/bills/${full.bill.id}`, undefined, cookie), 200)).bill;
  const fullInput = {
    key: randomUUID(),
    version: latest.version,
    scope: 'BILL',
    reason: 'ยกเลิกทั้งโต๊ะ',
  };
  const closed = await expect(
    await call(`/kitchen/${activeTicket.id}/cancel`, fullInput, chefCookie),
    200,
  );
  assert.equal(closed.bill.status, 'CANCELLED');
  assert.equal(closed.bill.activeTable, null);
  assert.equal(closed.bill.totalSatang, 0);
  assert.equal(
    await db.pos2BillChange.count({ where: { billId: full.bill.id, status: 'PENDING' } }),
    0,
  );
  assert.equal(
    await db.pos2KitchenTicket.count({
      where: { billId: full.bill.id, status: { not: 'CANCELLED' } },
    }),
    0,
  );
  await expect(await call(`/order/${full.bill.orderToken}`), 410);
  assert.ok(
    !(await expect(await call('/kitchen', undefined, chefCookie), 200)).tickets.some(
      (t) => t.billId === full.bill.id,
    ),
  );
  await expect(
    await call(`/kitchen/${full.ticket.id}`, { status: 'PREPARING' }, chefCookie, 'PATCH'),
    409,
  );
  await expect(
    await call(
      `/bills/${full.bill.id}/pay`,
      {
        key: randomUUID(),
        version: closed.bill.version,
        method: 'CASH',
        receivedSatang: 0,
      },
      cookie,
    ),
    409,
  );
  await open('CANCEL-FULL-QA'); // The cancelled table can be opened again.
  const logs = (await expect(await adminCall('/pos2/cancellations', undefined, adminCookie), 200))
    .cancellations;
  assert.equal(logs.filter((log) => log.billId === opened.bill.id).length, 3);
  assert.ok(
    logs.some(
      (log) => log.billId === full.bill.id && log.reason === fullInput.reason && log.actorName,
    ),
  );
  assert.equal(await db.auditLog.count({ where: { action: 'POS2_KITCHEN_CANCELLED' } }), 4);
  console.log(
    'PASS kitchen cancellation: chef permissions, admin shortcuts, partial/full cancellation, pending QR, billing, retries, history and table reuse.',
  );
}
