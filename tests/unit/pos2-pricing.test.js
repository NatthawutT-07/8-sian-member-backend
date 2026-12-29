import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  priceLines,
  totalOf,
  receiptItems,
  calculatePayment,
  addItems,
} from '../../src/pos2/service.js';

test('customer rounds limit each menu item to 10 while allowing a larger combined total', async () => {
  const dbReached = new Error('database reached');
  const db = {
    pos2Operation: {
      findUnique: async () => {
        throw dbReached;
      },
    },
  };
  const input = {
    key: randomUUID(),
    version: 0,
    items: [
      { itemId: randomUUID(), quantity: 11 },
      { itemId: randomUUID(), quantity: 10 },
    ],
  };
  await assert.rejects(addItems(db, 'customer', randomUUID(), input, true), { status: 400 });
  input.items[0].quantity = 10;
  await assert.rejects(
    addItems(db, 'customer', randomUUID(), input, true),
    (error) => error === dbReached,
  );
  input.items[0].quantity = 11;
  await assert.rejects(
    addItems(db, 'staff', randomUUID(), input, false),
    (error) => error === dbReached,
  );
});
import { openBillInput, addItemsInput, paymentInput } from '../../src/pos2/validation.js';

const main = { id: randomUUID(), name: 'หมูกระทะ', kind: 'MAIN', priceSatang: 19900, active: true };
const addon = {
  id: randomUUID(),
  name: 'ยำกุ้งสด',
  kind: 'ADDON',
  priceSatang: 5900,
  active: true,
};
test('free add-ons require the matching package, retain kitchen lines and disappear from receipts', () => {
  const free = {
    ...addon,
    priceSatang: 0,
    categoryId: randomUUID(),
    category: {
      id: randomUUID(),
      name: 'Included',
      active: true,
      billingMode: 'FREE',
      parentMainItemId: main.id,
    },
  };
  assert.throws(() => priceLines([{ itemId: free.id, quantity: 2 }], [free], []), { status: 403 });
  const order = priceLines([{ itemId: free.id, quantity: 2 }], [free], [main.id]);
  assert.equal(order[0].priceSatang, 0);
  assert.equal(order[0].categoryName, 'Included');
  assert.equal(order[0].quantity, 2);
  assert.deepEqual(receiptItems(order), []);
  assert.equal(receiptItems([{ kind: 'MAIN', priceSatang: 0, quantity: 1 }]).length, 1);
  assert.throws(
    () =>
      priceLines(
        [{ itemId: free.id, quantity: 1 }],
        [{ ...free, category: { ...free.category, active: false } }],
        [main.id],
      ),
    { status: 409 },
  );
});
test('POS2 snapshots server prices and includes every ordered item in the receipt total', () => {
  const lines = priceLines(
    [
      { itemId: main.id, quantity: 3 },
      { itemId: addon.id, quantity: 2 },
    ],
    [main, addon],
  );
  assert.equal(totalOf(lines), 71500);
  assert.equal(totalOf(receiptItems(lines)), 71500);
  assert.deepEqual(
    receiptItems(lines).map((i) => i.name),
    ['หมูกระทะ', 'ยำกุ้งสด'],
  );
  assert.equal(lines[1].name, 'ยำกุ้งสด');
  main.priceSatang = 20900;
  assert.equal(lines[0].priceSatang, 19900);
  assert.throws(
    () => priceLines([{ itemId: addon.id, quantity: 1 }], [{ ...addon, active: false }]),
    { status: 409 },
  );
  assert.throws(() => totalOf([{ priceSatang: 100000000, quantity: 2 }]), { status: 400 });
});

test('POS2 cash, transfer and mixed tenders reconcile without changing the bill total', () => {
  assert.deepEqual(calculatePayment(57300, { method: 'CASH', receivedSatang: 60000 }), {
    paymentMethod: 'CASH',
    transferSatang: 0,
    receivedSatang: 60000,
    changeSatang: 2700,
  });
  assert.deepEqual(calculatePayment(57300, { method: 'TRANSFER', receivedSatang: 57300 }), {
    paymentMethod: 'TRANSFER',
    transferSatang: 57300,
    receivedSatang: 57300,
    changeSatang: 0,
  });
  assert.deepEqual(
    calculatePayment(57300, { method: 'MIXED', receivedSatang: 60000, transferSatang: 30000 }),
    {
      paymentMethod: 'MIXED',
      transferSatang: 30000,
      receivedSatang: 60000,
      changeSatang: 2700,
    },
  );
  for (const input of [
    { method: 'MIXED', receivedSatang: 57299, transferSatang: 30000 },
    { method: 'MIXED', receivedSatang: 57300, transferSatang: 0 },
    { method: 'MIXED', receivedSatang: 57300, transferSatang: 57300 },
    { method: 'MIXED', receivedSatang: 57300 },
    { method: 'TRANSFER', receivedSatang: 60000 },
    { method: 'TRANSFER', receivedSatang: 57300, transferSatang: 57299 },
    { method: 'CASH', receivedSatang: 57300, transferSatang: 1 },
    { method: 'CASH', receivedSatang: 57300.5 },
    { method: 'MIXED', receivedSatang: 57300, transferSatang: -1 },
  ])
    assert.throws(() => calculatePayment(57300, input), { status: 400 });
  assert.equal(
    paymentInput.safeParse({
      key: randomUUID(),
      version: 0,
      method: 'MIXED',
      receivedSatang: 57300,
      transferSatang: 30000,
    }).success,
    true,
  );
  assert.equal(
    paymentInput.safeParse({
      key: randomUUID(),
      version: 0,
      method: 'MIXED',
      receivedSatang: 57300,
    }).success,
    false,
  );
});

test('POS2 accepts only bounded quantities, unique menu IDs, and server-owned totals', () => {
  const valid = { key: randomUUID(), tableLabel: 'A01', items: [{ itemId: main.id, quantity: 3 }] };
  assert.equal(openBillInput.safeParse(valid).success, true);
  for (const quantity of [0, -1, 1.5, 101]) {
    assert.equal(
      openBillInput.safeParse({ ...valid, items: [{ itemId: main.id, quantity }] }).success,
      false,
    );
  }
  assert.equal(
    openBillInput.safeParse({ ...valid, items: [valid.items[0], valid.items[0]] }).success,
    false,
  );
  assert.equal(openBillInput.safeParse({ ...valid, totalSatang: 1 }).success, false);
  assert.equal(openBillInput.safeParse({ ...valid, tableLabel: '<script>' }).success, false);
  assert.equal(
    addItemsInput.safeParse({ key: randomUUID(), version: 0, items: valid.items, priceSatang: 1 })
      .success,
    false,
  );
  assert.equal(
    paymentInput.safeParse({ key: randomUUID(), version: 0, method: 'CASH', receivedSatang: 0.5 })
      .success,
    false,
  );
});
