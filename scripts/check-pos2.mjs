// Creates and drops only its own disposable schema; never migrates the application schema.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config/env.js';
import { hashPassword } from '../src/shared/security.js';
import { receiptItems, totalOf } from '../src/pos2/service.js';
import { checkBillChanges } from './check-pos2-bill-changes.mjs';
import { checkKitchenCancellations } from './check-pos2-cancellations.mjs';

const require = createRequire(import.meta.url);
const exec = promisify(execFile);
const schema = `qa_pos2_${randomBytes(8).toString('hex')}`;
assert.match(schema, /^qa_pos2_[a-f0-9]{16}$/);
const url = new URL(process.env.DATABASE_URL);
url.searchParams.set('schema', schema);
const bootstrap = new PrismaClient();
const db = new PrismaClient({ datasourceUrl: url.href });
const origin = 'http://localhost:5173';
const password = 'Pos2-Test-Only-1234';
const serve = process.argv.includes('--serve');
const stateFile = fileURLToPath(new URL('../../.tmp/pos2-qa-state.json', import.meta.url));
let stopQa;
const stopped = new Promise((resolve) => {
  stopQa = resolve;
});
let server,
  created = false,
  base;
async function call(path, body, cookie, method = body ? 'POST' : 'GET') {
  return http(`/api/pos2${path}`, body, cookie, method);
}
async function http(path, body, cookie, method = body ? 'POST' : 'GET') {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
}
const adminCall = (path, body, cookie, method) => http(`/api/admin${path}`, body, cookie, method);
async function expect(response, status) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}
try {
  await bootstrap.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  created = true;
  await exec(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, DATABASE_URL: url.href },
    timeout: 60000,
  });
  await db.admin.create({
    data: { username: 'pos2-owner-qa', passwordHash: await hashPassword(password) },
  });
  const staff = await db.posUser.create({
    data: {
      username: 'pos2-qa',
      displayName: 'พนักงานทดสอบ V2',
      role: 'USER',
      passwordHash: await hashPassword(password),
    },
  });
  const chef = await db.posUser.create({
    data: {
      username: 'pos2-chef-qa',
      displayName: 'ครัวทดสอบ V2',
      role: 'CHEF',
      passwordHash: await hashPassword(password),
    },
  });
  const app = await createApp({
    db,
    config: {
      ...readConfig({
        FRONTEND_ORIGIN: origin,
        POS2_ORIGIN: process.env.POS2_QA_UI_ORIGIN || 'http://localhost:5174',
      }),
      apiRateLimit: 1000,
    },
  });
  if (serve)
    app.post(`/__qa_stop_${schema}`, (_req, res) => {
      res.json({ stopped: true });
      stopQa();
    });
  server = app.listen(serve ? 3102 : 0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  await expect(await call('/catalog'), 401);
  const login = await call('/login', { username: 'pos2-qa', password });
  const signedIn = await expect(login, 200);
  assert.equal(signedIn.user.id, staff.id);
  assert.equal(signedIn.user.role, 'USER');
  assert.equal(signedIn.user.passwordHash, undefined);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^pos2_session=/);
  const shiftInput = { key: randomUUID(), openingCashSatang: 100000 };
  const openedShift = await expect(await call('/shift/open', shiftInput, cookie), 200);
  assert.ok(openedShift.shift.id);
  assert.equal((await expect(await call('/shift/open', shiftInput, cookie), 200)).shift.id, openedShift.shift.id);
  await expect(await call('/me', undefined, cookie.replace('pos2_session=', 'pos_session=')), 401);
  await expect(await call('/login', { username: 'pos2-owner-qa', password }), 401);
  const ownerLogin = await adminCall('/login', { username: 'pos2-owner-qa', password });
  await expect(ownerLogin, 200);
  const adminCookie = ownerLogin.headers.get('set-cookie').split(';')[0];
  await expect(await call('/me', undefined, adminCookie), 401);
  await expect(await adminCall('/pos2/catalog', undefined, cookie), 401);
  await expect(
    await call(
      '/catalog',
      { name: 'forbidden', kind: 'MAIN', priceSatang: 1, active: true, sortOrder: 0 },
      cookie,
    ),
    403,
  );
  const catalog = (await expect(await call('/catalog', undefined, cookie), 200)).items;
  const main = catalog.find((i) => i.name === 'หมูกระทะ');
  const addon = (
    await expect(
      await adminCall(
        '/pos2/catalog',
        {
          name: 'ยำกุ้งสด',
          kind: 'ADDON',
          priceSatang: 5900,
          active: true,
          sortOrder: 1,
        },
        adminCookie,
      ),
      201,
    )
  ).item;
  const free = (
    await expect(
      await adminCall(
        '/pos2/catalog',
        {
          name: 'ตะแกรงย่าง',
          kind: 'ADDON',
          priceSatang: 0,
          active: true,
          sortOrder: 2,
        },
        adminCookie,
      ),
      201,
    )
  ).item;
  const first = {
    key: randomUUID(),
    tableLabel: 'A01',
    items: [
      { itemId: main.id, quantity: 3 },
      { itemId: addon.id, quantity: 1 },
    ],
    note: 'ไม่เผ็ด',
  };
  const opened = await expect(await call('/bills', first, cookie), 201);
  assert.equal(opened.bill.totalSatang, 65600);
  assert.equal(totalOf(receiptItems(opened.bill.items)), 65600);
  assert.equal(opened.ticket.items.length, 1);
  assert.ok(Number.isInteger(opened.ticket.queueNumber) && opened.ticket.queueNumber > 0);
  assert.equal(opened.ticket.note, 'ไม่เผ็ด');
  const printRequest = { key: randomUUID(), kind: 'BILL', billId: opened.bill.id };
  await expect(await call('/hardware/prints', printRequest), 401);
  const printJob = await expect(await call('/hardware/prints', printRequest, cookie), 201);
  assert.equal(printJob.replayed, false);
  assert.equal(printJob.job.status, 'REQUESTED');
  const printReplay = await expect(await call('/hardware/prints', printRequest, cookie), 200);
  assert.equal(printReplay.replayed, true);
  assert.equal(printReplay.job.id, printJob.job.id);
  await expect(
    await call('/hardware/prints', { ...printRequest, kind: 'TEST', billId: undefined }, cookie),
    409,
  );
  await expect(
    await call(`/hardware/prints/${printJob.job.id}`, { status: 'SENT' }, cookie, 'PATCH'),
    200,
  );
  await expect(
    await call(`/hardware/prints/${printJob.job.id}`, { status: 'SENT' }, cookie, 'PATCH'),
    200,
  );
  await expect(
    await call(`/hardware/prints/${printJob.job.id}`, { status: 'FAILED' }, cookie, 'PATCH'),
    409,
  );
  assert.equal(await db.pos2PrintJob.count(), 1);
  await expect(
    await call(
      '/hardware/prints',
      { key: randomUUID(), kind: 'RECEIPT', billId: opened.bill.id },
      cookie,
    ),
    409,
  );
  const entryClaim = { key: randomUUID(), kind: 'ENTRY', billId: opened.bill.id };
  await expect(await call('/hardware/prints', entryClaim, cookie), 201);
  assert.equal(
    (await expect(await call('/hardware/prints', entryClaim, cookie), 200)).replayed,
    true,
  );
  const replay = await expect(await call('/bills', first, cookie), 201);
  assert.equal(replay.bill.id, opened.bill.id);
  assert.equal(replay.ticket.queueNumber, opened.ticket.queueNumber);
  assert.equal(await db.pos2Bill.count(), 1);
  assert.equal(await db.pos2KitchenTicket.count(), 1);
  await expect(await call('/bills', { ...first, tableLabel: 'A02' }, cookie), 409);
  await expect(await call('/bills', { ...first, key: randomUUID() }, cookie), 409);
  await expect(
    await call(
      '/bills',
      { key: randomUUID(), tableLabel: 'B01', items: [{ itemId: addon.id, quantity: 1 }] },
      cookie,
    ),
    400,
  );
  await expect(
    await adminCall(
      '/pos2/catalog/' + main.id,
      {
        name: main.name,
        kind: 'MAIN',
        priceSatang: 20900,
        active: true,
        sortOrder: 1,
      },
      adminCookie,
      'PUT',
    ),
    200,
  );
  const detail = await expect(await call('/bills/' + opened.bill.id, undefined, cookie), 200);
  assert.equal(detail.bill.items[0].priceSatang, 19900);
  const token = opened.bill.orderToken;
  const customer = await expect(await call('/order/' + token), 200);
  assert.equal(customer.bill.packageSatang, 59700);
  assert.equal(customer.bill.addonSatang, 5900);
  assert.ok(customer.catalog.every((i) => i.kind === 'ADDON'));
  assert.equal(customer.bill.orderToken, undefined);
  assert.equal(customer.bill.openedBy, undefined);
  // Photo bytes are Admin-only writes; customers receive cached, versioned assets.
  const photo = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1kAAAAASUVORK5CYII=',
    'base64',
  );
  const photoPath = `/api/admin/pos2/catalog/${addon.id}/image`;
  const uploadPhoto = (bytes, auth = adminCookie, from = origin) =>
    fetch(base + photoPath, {
      method: 'PUT',
      headers: { Origin: from, 'Content-Type': 'image/png', ...(auth ? { Cookie: auth } : {}) },
      body: bytes,
    });
  await expect(await uploadPhoto(photo, ''), 401);
  await expect(await uploadPhoto(photo, cookie), 401);
  await expect(await uploadPhoto(photo, adminCookie, 'https://invalid.example'), 403);
  await expect(await uploadPhoto(Buffer.from('<svg onload="alert(1)"/>')), 400);
  await expect(await uploadPhoto(Buffer.alloc(2 * 1024 * 1024 + 1)), 413);
  const photographed = (await expect(await uploadPhoto(photo), 200)).item;
  assert.ok(photographed.imageUrl && photographed.imageVersion);
  assert.equal('imageData' in photographed, false);
  let photoReads = 0;
  const originalImageRead = db.pos2CatalogItem.findFirst.bind(db.pos2CatalogItem);
  db.pos2CatalogItem.findFirst = async (...args) => {
    photoReads++;
    return originalImageRead(...args);
  };
  try {
    const image = await http(photographed.imageUrl);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal(image.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.match(image.headers.get('cache-control'), /immutable/);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), photo);
    assert.equal((await http(photographed.imageUrl)).status, 200);
    assert.equal(photoReads, 1, 'Repeated image requests must use the bounded cache');
  } finally {
    db.pos2CatalogItem.findFirst = originalImageRead;
  }
  const photoMenu = await expect(await call(`/order/${token}`), 200);
  assert.equal(
    photoMenu.catalog.find((item) => item.id === addon.id).imageUrl,
    photographed.imageUrl,
  );
  assert.equal(photoMenu.bill.totalSatang, opened.bill.totalSatang);
  assert.equal(photoMenu.bill.version, opened.bill.version);
  assert.equal(JSON.stringify(photoMenu).includes('imageData'), false);
  const replacedPhoto = (await expect(await uploadPhoto(photo), 200)).item;
  assert.notEqual(replacedPhoto.imageUrl, photographed.imageUrl);
  await expect(await http(photographed.imageUrl), 404);
  await expect(
    await adminCall(`/pos2/catalog/${addon.id}/image`, undefined, adminCookie, 'DELETE'),
    200,
  );
  await expect(await http(replacedPhoto.imageUrl), 404);
  assert.equal(
    (await expect(await call('/catalog', undefined, cookie), 200)).items.find(
      (item) => item.id === addon.id,
    ).imageUrl,
    null,
  );
  console.log(
    'PASS menu photos: Admin permissions, MIME/size/origin rejection, versioned URLs, byte-only image reads, cache reuse, replacement and removal; bill amounts unchanged.',
  );
  await expect(
    await call(`/order/${token}/items`, {
      key: randomUUID(),
      version: 0,
      items: [{ itemId: main.id, quantity: 1 }],
    }),
    403,
  );
  const addition = {
    key: randomUUID(),
    version: 0,
    items: [{ itemId: free.id, quantity: 1 }],
    note: '',
  };
  const added = await expect(await call(`/order/${token}/items`, addition), 200);
  assert.equal(added.bill.version, 1);
  await expect(await call(`/order/${token}/items`, addition), 200);
  assert.equal(await db.pos2KitchenTicket.count(), 2);
  const attempts = await Promise.all(
    [0, 1].map(() =>
      call(
        `/bills/${opened.bill.id}/items`,
        {
          key: randomUUID(),
          version: 1,
          items: [{ itemId: addon.id, quantity: 1 }],
          note: '',
        },
        cookie,
      ),
    ),
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  let current = (await expect(await call('/bills/' + opened.bill.id, undefined, cookie), 200)).bill;
  assert.equal(current.totalSatang, 71500);
  await expect(
    await call(
      `/bills/${current.id}/pay`,
      { key: randomUUID(), version: current.version, method: 'CASH', receivedSatang: 80000 },
      cookie,
    ),
    409,
  );
  const jobs = (await expect(await call('/kitchen', undefined, cookie), 200)).tickets;
  assert.equal(jobs.length, 3);
  assert.equal(new Set(jobs.map((job) => job.queueNumber)).size, 3);
  assert.deepEqual(
    jobs.map((job) => job.queueNumber),
    jobs.map((job) => job.queueNumber).sort((a, b) => a - b),
  );
  for (const job of jobs) {
    await expect(await call(`/kitchen/${job.id}`, { status: 'DONE' }, cookie, 'PATCH'), 409);
    await expect(await call(`/kitchen/${job.id}`, { status: 'PREPARING' }, cookie, 'PATCH'), 200);
    assert.equal(
      (await db.pos2KitchenTicket.findUnique({ where: { id: job.id } })).queueNumber,
      job.queueNumber,
    );
    await expect(await call(`/kitchen/${job.id}`, { status: 'DONE' }, cookie, 'PATCH'), 200);
  }
  current = (await expect(await call('/bills/' + opened.bill.id, undefined, cookie), 200)).bill;
  await expect(
    await call(
      `/bills/${current.id}/pay`,
      { key: randomUUID(), version: current.version, method: 'CASH', receivedSatang: 1 },
      cookie,
    ),
    400,
  );
  const pay = {
    key: randomUUID(),
    version: current.version,
    method: 'CASH',
    receivedSatang: 80000,
  };
  const paid = await expect(await call(`/bills/${current.id}/pay`, pay, cookie), 200);
  assert.equal(paid.bill.changeSatang, 8500);
  assert.equal(paid.bill.transferSatang, 0);
  assert.equal(paid.bill.activeTable, null);
  await expect(
    await call(
      '/hardware/prints',
      { key: randomUUID(), kind: 'ENTRY', billId: paid.bill.id },
      cookie,
    ),
    409,
  );
  const receiptClaim = { key: randomUUID(), kind: 'RECEIPT', billId: paid.bill.id };
  await expect(await call('/hardware/prints', receiptClaim, cookie), 201);
  assert.equal(
    (await expect(await call('/hardware/prints', receiptClaim, cookie), 200)).replayed,
    true,
  );
  await expect(await call(`/bills/${current.id}/pay`, pay, cookie), 200);
  await expect(await call(`/order/${token}`), 410);
  await expect(
    await call(
      `/bills/${current.id}/items`,
      { ...addition, key: randomUUID(), version: paid.bill.version },
      cookie,
    ),
    409,
  );
  const mixedBill = (
    await expect(
      await call(
        '/bills',
        { key: randomUUID(), tableLabel: 'MIXED-QA', items: [{ itemId: main.id, quantity: 1 }] },
        cookie,
      ),
      201,
    )
  ).bill;
  const mixed = {
    key: randomUUID(),
    version: mixedBill.version,
    method: 'MIXED',
    receivedSatang: 25900,
    transferSatang: 5900,
  };
  await expect(
    await call(
      `/bills/${mixedBill.id}/pay`,
      { ...mixed, key: randomUUID(), receivedSatang: 20899 },
      cookie,
    ),
    400,
  );
  await expect(
    await call(
      `/bills/${mixedBill.id}/pay`,
      { ...mixed, key: randomUUID(), transferSatang: mixedBill.totalSatang },
      cookie,
    ),
    400,
  );
  const mixedPaid = await expect(await call(`/bills/${mixedBill.id}/pay`, mixed, cookie), 200);
  assert.equal(mixedPaid.bill.paymentMethod, 'MIXED');
  assert.equal(mixedPaid.bill.totalSatang, 20900);
  assert.equal(mixedPaid.bill.transferSatang, 5900);
  assert.equal(mixedPaid.bill.receivedSatang, 25900);
  assert.equal(mixedPaid.bill.changeSatang, 5000);
  const mixedReplay = await expect(await call(`/bills/${mixedBill.id}/pay`, mixed, cookie), 200);
  assert.equal(mixedReplay.bill.id, mixedPaid.bill.id);
  await expect(
    await call(`/bills/${mixedBill.id}/pay`, { ...mixed, transferSatang: 6000 }, cookie),
    409,
  );
  const transferBill = (
    await expect(
      await call(
        '/bills',
        { key: randomUUID(), tableLabel: 'TRANSFER-QA', items: [{ itemId: main.id, quantity: 1 }] },
        cookie,
      ),
      201,
    )
  ).bill;
  const transferPaid = await expect(
    await call(
      `/bills/${transferBill.id}/pay`,
      {
        key: randomUUID(),
        version: 0,
        method: 'TRANSFER',
        receivedSatang: transferBill.totalSatang,
      },
      cookie,
    ),
    200,
  );
  assert.equal(transferPaid.bill.transferSatang, transferBill.totalSatang);
  assert.equal(transferPaid.bill.changeSatang, 0);
  // QR orders wait outside the payable bill until kitchen completion, exactly once.
  const qrBill = (
    await expect(
      await call(
        '/bills',
        { key: randomUUID(), tableLabel: 'QR-WAIT-QA', items: [{ itemId: main.id, quantity: 1 }] },
        cookie,
      ),
      201,
    )
  ).bill;
  const streamAbort = new AbortController();
  const stream = await fetch(`${base}/api/pos2/order/${qrBill.orderToken}/events`, {
    headers: { Origin: origin },
    signal: AbortSignal.any([streamAbort.signal, AbortSignal.timeout(15000)]),
  });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: changed/);
  try {
    const requested = {
      key: randomUUID(),
      version: qrBill.version,
      items: [{ itemId: addon.id, quantity: 2 }],
      note: '',
    };
    const waiting = await expect(await call(`/order/${qrBill.orderToken}/items`, requested), 200);
    const throttled = await call(`/order/${qrBill.orderToken}/items`, { ...requested, key: randomUUID(), version: waiting.bill.version });
    await expect(throttled, 429);
    assert.ok(Number(throttled.headers.get('Retry-After')) > 0);
    assert.equal(waiting.bill.totalSatang, 20900);
    assert.equal(waiting.bill.items.length, 1);
    await expect(await call(`/order/${qrBill.orderToken}/items`, requested), 200);
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: changed/);
    const ticket = await db.pos2KitchenTicket.findFirst({ where: { billId: qrBill.id } });
    assert.equal(await db.pos2KitchenTicket.count({ where: { billId: qrBill.id } }), 1);
    await expect(
      await call(`/kitchen/${ticket.id}`, { status: 'PREPARING' }, cookie, 'PATCH'),
      200,
    );
    assert.equal((await db.pos2Bill.findUnique({ where: { id: qrBill.id } })).totalSatang, 20900);
    // Concurrent completion cannot append the same two portions twice.
    const completions = await Promise.all(
      [0, 1].map(() => call(`/kitchen/${ticket.id}`, { status: 'DONE' }, cookie, 'PATCH')),
    );
    assert.deepEqual(completions.map((r) => r.status).sort(), [200, 409]);
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: changed/);
    const ready = await expect(await call(`/order/${qrBill.orderToken}`), 200);
    assert.equal(ready.bill.totalSatang, 32700);
    assert.equal(ready.bill.items.length, 2);
    assert.equal(ready.tickets[0].status, 'DONE');
    await expect(await call(`/kitchen/${ticket.id}`, { status: 'DONE' }, cookie, 'PATCH'), 409);
    const paidQr = await expect(
      await call(
        `/bills/${qrBill.id}/pay`,
        {
          key: randomUUID(),
          version: ready.bill.version,
          method: 'TRANSFER',
          receivedSatang: 32700,
        },
        cookie,
      ),
      200,
    );
    assert.equal(paidQr.bill.totalSatang, 32700);
  } finally {
    streamAbort.abort();
    await reader.cancel().catch(() => {});
  }
  // Category management and eligibility are enforced independently of the UI.
  const groups = (await expect(await adminCall('/pos2/categories', undefined, adminCookie), 200))
    .categories;
  const includedGroup = groups.find((group) => group.billingMode === 'FREE');
  assert.equal(includedGroup.parentMainItemId, main.id);
  await expect(await adminCall('/pos2/categories', undefined, cookie), 401);
  const categoryBody = {
    name: 'QA Drinks',
    billingMode: 'PAID',
    parentMainItemId: null,
    active: true,
    sortOrder: 30,
  };
  const drinkGroup = (
    await expect(await adminCall('/pos2/categories', categoryBody, adminCookie), 201)
  ).category;
  await expect(await adminCall('/pos2/categories', categoryBody, adminCookie), 409);
  await expect(
    await adminCall(
      '/pos2/categories',
      { ...categoryBody, name: 'Invalid parent', billingMode: 'FREE', parentMainItemId: addon.id },
      adminCookie,
    ),
    400,
  );
  await expect(
    await adminCall(
      `/pos2/categories/${drinkGroup.id}`,
      { ...categoryBody, billingMode: 'FREE', parentMainItemId: main.id },
      adminCookie,
      'PUT',
    ),
    400,
  );
  const drinkInput = {
    name: 'QA Drink',
    kind: 'ADDON',
    priceSatang: 2500,
    active: true,
    sortOrder: 30,
    categoryId: drinkGroup.id,
  };
  const drink = (await expect(await adminCall('/pos2/catalog', drinkInput, adminCookie), 201)).item;
  const { categoryId: omittedCategory, ...legacyDrinkInput } = drinkInput;
  assert.equal(
    (
      await expect(
        await adminCall(`/pos2/catalog/${drink.id}`, legacyDrinkInput, adminCookie, 'PUT'),
        200,
      )
    ).item.categoryId,
    drinkGroup.id,
  );
  await expect(
    await adminCall(
      '/pos2/catalog',
      { ...drinkInput, name: 'Invalid free charge', categoryId: includedGroup.id },
      adminCookie,
    ),
    400,
  );
  await expect(
    await adminCall(
      '/pos2/catalog',
      { ...drinkInput, name: 'Invalid paid zero', priceSatang: 0 },
      adminCookie,
    ),
    400,
  );
  const sea = catalog.find((item) => item.kind === 'MAIN' && item.id !== main.id);
  await expect(
    await call(
      '/bills',
      {
        key: randomUUID(),
        tableLabel: 'CATEGORY-DENIED',
        items: [
          { itemId: sea.id, quantity: 1 },
          { itemId: free.id, quantity: 1 },
        ],
      },
      cookie,
    ),
    403,
  );
  const seaBill = (
    await expect(
      await call(
        '/bills',
        { key: randomUUID(), tableLabel: 'CATEGORY-SEA', items: [{ itemId: sea.id, quantity: 1 }] },
        cookie,
      ),
      201,
    )
  ).bill;
  const seaMenu = await expect(await call(`/order/${seaBill.orderToken}`), 200);
  assert.equal(
    seaMenu.catalog.some((item) => item.id === free.id),
    false,
  );
  assert.equal(
    seaMenu.catalog.some((item) => item.id === drink.id),
    true,
  );
  const forged = {
    key: randomUUID(),
    version: seaBill.version,
    items: [{ itemId: free.id, quantity: 2 }],
  };
  await expect(await call(`/order/${seaBill.orderToken}/items`, forged), 403);
  await expect(await call(`/bills/${seaBill.id}/items`, forged, cookie), 403);
  const seaAdded = await expect(
    await call(
      `/bills/${seaBill.id}/items`,
      { ...forged, key: randomUUID(), items: [{ itemId: drink.id, quantity: 1 }] },
      cookie,
    ),
    200,
  );
  assert.equal(seaAdded.bill.totalSatang, seaBill.totalSatang + 2500);
  await expect(
    await adminCall(
      `/pos2/categories/${drinkGroup.id}`,
      { ...categoryBody, active: false },
      adminCookie,
      'PUT',
    ),
    200,
  );
  assert.equal(
    (await expect(await call(`/order/${seaBill.orderToken}`), 200)).catalog.some(
      (item) => item.id === drink.id,
    ),
    false,
  );
  await expect(
    await call(
      `/bills/${seaBill.id}/items`,
      {
        key: randomUUID(),
        version: seaAdded.bill.version,
        items: [{ itemId: drink.id, quantity: 1 }],
      },
      cookie,
    ),
    409,
  );
  await expect(
    await call(`/kitchen/${seaAdded.ticket.id}`, { status: 'PREPARING' }, cookie, 'PATCH'),
    200,
  );
  await expect(
    await call(`/kitchen/${seaAdded.ticket.id}`, { status: 'DONE' }, cookie, 'PATCH'),
    200,
  );
  await expect(
    await call(
      `/bills/${seaBill.id}/pay`,
      {
        key: randomUUID(),
        version: seaAdded.bill.version,
        method: 'TRANSFER',
        receivedSatang: seaAdded.bill.totalSatang,
      },
      cookie,
    ),
    200,
  );
  await expect(
    await adminCall(`/pos2/categories/${drinkGroup.id}`, categoryBody, adminCookie, 'PUT'),
    200,
  );
  const porkBill = (
    await expect(
      await call(
        '/bills',
        {
          key: randomUUID(),
          tableLabel: 'CATEGORY-FREE',
          items: [
            { itemId: main.id, quantity: 1 },
            { itemId: free.id, quantity: 3 },
          ],
        },
        cookie,
      ),
      201,
    )
  ).bill;
  assert.equal(porkBill.totalSatang, 20900);
  assert.equal(porkBill.items.length, 2);
  assert.equal(receiptItems(porkBill.items).length, 1);
  const includedTicket = await db.pos2KitchenTicket.findFirst({ where: { billId: porkBill.id } });
  assert.equal(includedTicket.items[0].quantity, 3);
  await expect(
    await call(`/kitchen/${includedTicket.id}`, { status: 'PREPARING' }, cookie, 'PATCH'),
    200,
  );
  await expect(
    await call(`/kitchen/${includedTicket.id}`, { status: 'DONE' }, cookie, 'PATCH'),
    200,
  );
  await expect(
    await call(
      `/bills/${porkBill.id}/pay`,
      { key: randomUUID(), version: porkBill.version, method: 'TRANSFER', receivedSatang: 20900 },
      cookie,
    ),
    200,
  );
  console.log(
    'PASS categories: Admin CRUD, package-scoped free menu, forged-order rejection, paid-price validation, disabled categories, included kitchen quantities and unchanged charge totals.',
  );
  await expect(await call('/logout', {}, cookie), 200);
  await expect(await call('/me', undefined, cookie), 401);
  const chefLogin = await call('/login', { username: 'pos2-chef-qa', password });
  assert.equal((await expect(chefLogin, 200)).user.role, 'CHEF');
  let chefCookie = chefLogin.headers.get('set-cookie').split(';')[0];
  await expect(await call('/kitchen', undefined, chefCookie), 200);
  await expect(await call('/bills', undefined, chefCookie), 403);
  await expect(await call('/bills', first, chefCookie), 403);
  await expect(await call('/catalog', undefined, chefCookie), 403);
  await expect(
    await call(
      '/hardware/prints',
      { key: randomUUID(), kind: 'BILL', billId: current.id },
      chefCookie,
    ),
    403,
  );
  const chefTestPrint = await expect(
    await call('/hardware/prints', { key: randomUUID(), kind: 'TEST' }, chefCookie),
    201,
  );
  await expect(
    await call(`/hardware/prints/${chefTestPrint.job.id}`, { status: 'SENT' }, chefCookie, 'PATCH'),
    200,
  );
  await expect(
    await adminCall(
      `/pos/users/${chef.id}`,
      { displayName: chef.displayName, role: 'USER', active: true },
      adminCookie,
      'PUT',
    ),
    200,
  );
  await expect(await call('/me', undefined, chefCookie), 401);
  await expect(
    await adminCall(
      `/pos/users/${chef.id}`,
      { displayName: chef.displayName, role: 'CHEF', active: true },
      adminCookie,
      'PUT',
    ),
    200,
  );
  const chefAgain = await call('/login', { username: 'pos2-chef-qa', password });
  await expect(chefAgain, 200);
  chefCookie = chefAgain.headers.get('set-cookie').split(';')[0];
  await expect(
    await adminCall(
      `/pos/users/${chef.id}`,
      { displayName: chef.displayName, active: false },
      adminCookie,
      'PUT',
    ),
    200,
  );
  await expect(await call('/me', undefined, chefCookie), 401);
  await expect(await call('/login', { username: 'pos2-chef-qa', password }), 401);
  await expect(
    await adminCall(
      `/pos/users/${chef.id}`,
      { displayName: chef.displayName, active: true },
      adminCookie,
      'PUT',
    ),
    200,
  );
  await expect(await call('/me', undefined, chefCookie), 401);
  const freshStaff = await call('/login', { username: 'pos2-qa', password });
  await expect(freshStaff, 200);
  const freshCookie = freshStaff.headers.get('set-cookie').split(';')[0];
  const pos1Login = await http('/api/pos/login', { username: 'pos2-qa', password });
  await expect(pos1Login, 200);
  const pos1Cookie = pos1Login.headers.get('set-cookie').split(';')[0];
  await expect(await call('/me', undefined, pos1Cookie), 401);
  await expect(
    await adminCall(
      `/pos/users/${staff.id}/password`,
      {
        newPassword: password,
        adminPassword: password,
        reason: 'QA session revocation for shared staff account',
      },
      adminCookie,
    ),
    200,
  );
  await expect(await call('/me', undefined, freshCookie), 401);
  await expect(await http('/api/pos/me', undefined, pos1Cookie), 401);
  await expect(
    await adminCall(
      `/pos/users/${staff.id}`,
      {
        confirmName: staff.username,
        reason: 'QA prevent deletion of staff referenced by POS2 bills',
      },
      adminCookie,
      'DELETE',
    ),
    409,
  );
  // Session revocation above intentionally invalidated the original cashier cookie.
  const correctionLogin = await call('/login', { username: 'pos2-qa', password });
  await expect(correctionLogin, 200);
  await checkBillChanges({
    db,
    call,
    adminCall,
    expect,
    cookie: correctionLogin.headers.get('set-cookie').split(';')[0],
    adminCookie,
    main,
  });
  const cancelChefLogin = await call('/login', { username: 'pos2-chef-qa', password });
  await expect(cancelChefLogin, 200);
  await checkKitchenCancellations({
    db,
    call,
    adminCall,
    expect,
    cookie: correctionLogin.headers.get('set-cookie').split(';')[0],
    chefCookie: cancelChefLogin.headers.get('set-cookie').split(';')[0],
    adminCookie,
    main,
  });
  await expect(await adminCall('/logout', {}, adminCookie), 200);
  assert.equal(await db.posSale.count(), 0);
  assert.equal(await db.tableOrder.count(), 0);
  assert.equal(await db.posSession.count(), 0);
  assert.equal(await db.adminSession.count(), 0);
  console.log(
    'PASS POS2: isolated migration, own sessions, server prices, unified receipt, kitchen queue, customer ordering, concurrent updates, idempotent retries, payment, QR closure and audited print claims; POS1 unchanged.',
  );
  if (serve) {
    await db.pos2CatalogItem.update({ where: { id: main.id }, data: { priceSatang: 19900 } });
    await mkdir(new URL('../../.tmp/', import.meta.url), { recursive: true });
    await writeFile(stateFile, JSON.stringify({ schema, stopUrl: `${base}/__qa_stop_${schema}` }));
    console.log(
      'Disposable POS2 UI QA server: http://localhost:3102 (test cashier: pos2-qa; test admin: pos2-owner-qa; password: Pos2-Test-Only-1234)',
    );
    process.once('SIGINT', stopQa);
    process.once('SIGTERM', stopQa);
    await stopped;
  }
} finally {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await db.$disconnect();
  if (created) await bootstrap.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
  await bootstrap.$disconnect();
  if (serve) await unlink(stateFile).catch(() => {});
}
