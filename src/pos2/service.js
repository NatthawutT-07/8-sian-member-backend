import { requireShift } from './reports.js';
import { randomUUID } from 'node:crypto';
import { checkCustomerOrderThrottle } from './order-throttle.js';
import { digest, sessionToken } from '../shared/security.js';
import { catalogFields } from './catalog.js';

export function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export function eligibleCatalogItem(item, mainItemIds = []) {
  if (!item.active) return false;
  if (item.kind !== 'ADDON') return true;
  if (!item.category) return !('categoryId' in item) && item.priceSatang > 0;
  return (
    item.category.active &&
    (!item.category.parentMainItemId || mainItemIds.includes(item.category.parentMainItemId))
  );
}

export function priceLines(requested, catalog, mainItemIds = []) {
  return requested.map(({ itemId, quantity }) => {
    const item = catalog.find((entry) => entry.id === itemId && entry.active);
    if (item?.category?.parentMainItemId && !mainItemIds.includes(item.category.parentMainItemId))
      fail(403, 'เมนูนี้ใช้ได้เฉพาะโต๊ะที่เลือกแพ็กเกจของหมวดนี้');
    if (!item || !eligibleCatalogItem(item, mainItemIds))
      fail(409, 'เมนูหรือหมวดถูกปิด กรุณาโหลดเมนูใหม่');
    return {
      itemId,
      name: item.name,
      kind: item.kind,
      priceSatang: item.category?.billingMode === 'FREE' ? 0 : item.priceSatang,
      quantity,
      ...(item.category ? { categoryId: item.category.id, categoryName: item.category.name } : {}),
    };
  });
}

export function totalOf(items) {
  const total = items.reduce((sum, item) => sum + item.priceSatang * item.quantity, 0);
  if (!Number.isSafeInteger(total) || total > 100000000) fail(400, 'ยอดบิลเกินขอบเขตที่รองรับ');
  return total;
}

// Free add-ons remain in order/kitchen history but are omitted from payable receipts.
export function receiptItems(items) {
  return items.filter((item) => item.kind !== 'ADDON' || item.priceSatang > 0);
}

export function calculatePayment(totalSatang, input) {
  const amount = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 100000000;
  if (!amount(totalSatang) || !amount(input.receivedSatang)) fail(400, 'จำนวนเงินไม่ถูกต้อง');
  const transferSatang = input.method === 'TRANSFER' ? totalSatang : (input.transferSatang ?? 0);
  if (!amount(transferSatang)) fail(400, 'ยอดโอนไม่ถูกต้อง');
  if (input.method === 'CASH') {
    if (transferSatang !== 0) fail(400, 'ชำระเงินสดต้องไม่มียอดโอน');
  } else if (input.method === 'TRANSFER') {
    if (
      input.receivedSatang !== totalSatang ||
      (input.transferSatang !== undefined && input.transferSatang !== totalSatang)
    ) {
      fail(400, 'ยอดโอนต้องตรงกับยอดบิล');
    }
  } else if (input.method === 'MIXED') {
    if (transferSatang <= 0 || transferSatang >= totalSatang)
      fail(400, 'การจ่ายผสมต้องมียอดเงินสดและเงินโอนมากกว่า 0');
  } else fail(400, 'วิธีชำระเงินไม่ถูกต้อง');
  if (input.receivedSatang < totalSatang) fail(400, 'จำนวนเงินที่รับไม่เพียงพอ');
  return {
    paymentMethod: input.method,
    transferSatang,
    receivedSatang: input.receivedSatang,
    changeSatang: input.receivedSatang - totalSatang,
  };
}

export async function performOperation(db, actor, type, input, work) {
  const requestHash = digest(JSON.stringify({ actor, type, input }));
  const replay = (operation) => {
    if (operation.requestHash !== requestHash) fail(409, 'รหัสรายการนี้ถูกใช้กับข้อมูลอื่นแล้ว');
    return operation.result;
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    const previous = await db.pos2Operation.findUnique({ where: { key: input.key } });
    if (previous) return replay(previous);
    try {
      return await db.$transaction(
        async (tx) => {
          const result = JSON.parse(JSON.stringify(await work(tx)));
          await tx.pos2Operation.create({ data: { key: input.key, requestHash, result } });
          return result;
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (['P2002', 'P2034'].includes(error.code)) {
        const committed = await db.pos2Operation.findUnique({ where: { key: input.key } });
        if (committed) return replay(committed);
        if (error.code === 'P2034' && attempt < 2) continue;
        fail(409, 'โต๊ะหรือบิลมีการเปลี่ยนแปลง กรุณาโหลดข้อมูลอีกครั้ง');
      }
      throw error;
    }
  }
}

async function makeTicket(tx, billId, items, note, actor, pending = false) {
  const kitchenItems = items.filter((item) => item.kind === 'ADDON');
  if (!kitchenItems.length) return null;
  return tx.pos2KitchenTicket.create({
    data: {
      billId,
      items: kitchenItems.map((item) => (pending ? { ...item, billingPending: true } : item)),
      note,
      createdBy: actor,
    },
  });
}

export async function openBill(db, actor, input) {
  return performOperation(db, actor, 'OPEN', input, async (tx) => {
    await requireShift(tx);
    const catalog = await tx.pos2CatalogItem.findMany({
      where: { id: { in: input.items.map((i) => i.itemId) } },
      select: catalogFields,
    });
    const items = priceLines(
      input.items,
      catalog,
      catalog.filter((item) => item.kind === 'MAIN').map((item) => item.id),
    );
    if (!items.some((item) => item.kind === 'MAIN'))
      fail(400, 'กรุณาเลือกแพ็กเกจหลักอย่างน้อย 1 คน');
    const id = randomUUID();
    const bill = await tx.pos2Bill.create({
      data: {
        id,
        receiptNumber: `P2-${id.toUpperCase()}`,
        tableLabel: input.tableLabel,
        activeTable: input.tableLabel.toUpperCase(),
        orderToken: sessionToken(),
        items,
        totalSatang: totalOf(items),
        openedBy: actor,
      },
    });
    const ticket = await makeTicket(tx, bill.id, items, input.note, actor);
    return { bill, ticket };
  });
}

async function editableBill(tx, id, version) {
  const bill = await tx.pos2Bill.findUnique({ where: { id } });
  if (!bill) fail(404, 'ไม่พบบิลนี้');
  if (bill.status !== 'OPEN') fail(409, 'บิลนี้ปิดหรือยกเลิกแล้ว ไม่สามารถแก้ไขได้');
  if (bill.version !== version) fail(409, 'บิลมีการเปลี่ยนแปลง กรุณาโหลดข้อมูลอีกครั้ง');
  return bill;
}

export async function addItems(db, actor, id, input, customer = false) {
  if (customer && input.items.some((item) => item.quantity > 10))
    fail(400, 'จำนวนอาหารไม่ถูกต้อง กรุณาปรับรายการแล้วลองใหม่');
  return performOperation(db, actor, `ADD:${id}`, input, async (tx) => {
    const previous = await editableBill(tx, id, input.version);
    if (customer) {
      const now = new Date();
      const recent = await tx.pos2KitchenTicket.findMany({
        where: {
          billId: id,
          createdBy: `customer:${id}`,
          createdAt: { gte: new Date(now.getTime() - 60000) },
        },
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: { createdAt: true },
      });
      checkCustomerOrderThrottle(recent, now);
    }
    const catalog = await tx.pos2CatalogItem.findMany({
      where: { id: { in: input.items.map((i) => i.itemId) } },
      select: catalogFields,
    });
    const mainItemIds = [
      ...previous.items.filter((item) => item.kind === 'MAIN').map((item) => item.itemId),
      ...(!customer ? catalog.filter((item) => item.kind === 'MAIN').map((item) => item.id) : []),
    ];
    const added = priceLines(input.items, catalog, mainItemIds);
    if (customer && added.some((item) => item.kind !== 'ADDON')) {
      fail(403, 'ลูกค้าสั่งเพิ่มได้เฉพาะเมนูรอง กรุณาติดต่อเคาน์เตอร์เพื่อเปลี่ยนแพ็กเกจ');
    }
    const pendingTickets = await tx.pos2KitchenTicket.findMany({
      where: { billId: id, status: { in: ['NEW', 'PREPARING'] } },
    });
    const pendingItems = pendingTickets.flatMap((ticket) =>
      ticket.items.filter((item) => item.billingPending),
    );
    totalOf([...previous.items, ...pendingItems, ...added]);
    const items = customer ? previous.items : [...previous.items, ...added];
    if (previous.items.length + pendingItems.length + added.length > 400)
      fail(400, 'รายการในบิลเต็มแล้ว กรุณาติดต่อผู้ดูแล');
    const bill = await tx.pos2Bill.update({
      where: { id },
      data: {
        items,
        totalSatang: totalOf(items),
        version: { increment: 1 },
      },
    });
    const ticket = await makeTicket(tx, id, added, input.note, actor, customer);
    return { bill, ticket };
  });
}

export async function payBill(db, actor, id, input) {
  return performOperation(db, actor, `PAY:${id}`, input, async (tx) => {
    const shift = await requireShift(tx);
    const previous = await editableBill(tx, id, input.version);
    if (await tx.pos2BillChange.findFirst({ where: { billId: id, status: 'PENDING' } }))
      fail(409, 'รอแอดมินแก้ไขบิลก่อนรับชำระ');
    if (
      await tx.pos2KitchenTicket.count({
        where: { billId: id, status: { in: ['NEW', 'PREPARING'] } },
      })
    ) {
      fail(409, 'ยังมีรายการค้างในครัว กรุณาตรวจสอบก่อนปิดบิล');
    }
    const payment = calculatePayment(previous.totalSatang, input);
    const bill = await tx.pos2Bill.update({
      where: { id },
      data: {
        status: 'PAID',
        shiftId: shift.id,
        activeTable: null,
        paidAt: new Date(),
        paidBy: actor,
        paidTotalSatang: previous.totalSatang,
        ...payment,
        version: { increment: 1 },
      },
    });
    return { bill };
  });
}

// Post newly placed QR orders only once, in the same transaction as kitchen completion.
// Older tickets have no billingPending marker and are already included in the bill.
export async function advanceTicket(db, id, status) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          const ticket = await tx.pos2KitchenTicket.findUnique({ where: { id } });
          const from = status === 'PREPARING' ? 'NEW' : 'PREPARING';
          if (!ticket || ticket.status !== from) fail(409, 'สถานะงานเปลี่ยนไปแล้ว กรุณาโหลดใหม่');
          if (status === 'DONE') {
            const pending = ticket.items
              .filter((item) => item.billingPending)
              .map(({ billingPending, ...item }) => item);
            if (pending.length) {
              const bill = await tx.pos2Bill.findUnique({ where: { id: ticket.billId } });
              if (!bill || bill.status !== 'OPEN') fail(409, 'บิลนี้ปิดแล้ว');
              const items = [...bill.items, ...pending];
              await tx.pos2Bill.update({
                where: { id: bill.id },
                data: { items, totalSatang: totalOf(items), version: { increment: 1 } },
              });
            }
          }
          await tx.pos2KitchenTicket.update({
            where: { id },
            data: {
              status,
              items:
                status === 'DONE'
                  ? ticket.items.map(({ billingPending, ...item }) => item)
                  : ticket.items,
              completedAt: status === 'DONE' ? new Date() : null,
            },
          });
          return ticket.billId;
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (error.code === 'P2034' && attempt < 2) continue;
      throw error;
    }
  }
}
