import { requireShift } from './reports.js';
import { z } from 'zod';
import { fail, performOperation, totalOf } from './service.js';

export const requestChangeInput = z
  .object({
    key: z.string().uuid(),
    version: z.number().int().nonnegative(),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export const resolveChangeInput = z
  .object({
    key: z.string().uuid(),
    version: z.number().int().nonnegative(),
    reason: z.string().trim().min(3).max(500),
    quantities: z.array(z.number().int().min(0).max(999)).min(1).max(400),
    settlement: z.enum(['NONE', 'CASH', 'TRANSFER']),
  })
  .strict();

export function correctedItems(items, quantities) {
  if (items.length !== quantities.length) fail(409, 'รายการเปลี่ยนไป กรุณาโหลดบิลใหม่');
  const updated = items
    .map((item, index) => {
      if (item.kind !== 'MAIN' && item.quantity !== quantities[index])
        fail(400, 'แก้ไขได้เฉพาะจำนวนคนของแพ็กเกจ');
      return { ...item, quantity: quantities[index] };
    })
    .filter((item) => item.quantity > 0);
  if (!updated.some((item) => item.kind === 'MAIN')) fail(400, 'ต้องเหลือแพ็กเกจอย่างน้อย 1 คน');
  return updated;
}

export async function requestBillChange(db, actor, id, input) {
  return performOperation(db, actor, `REQUEST_CHANGE:${id}`, input, async (tx) => {
    const bill = await tx.pos2Bill.findUnique({ where: { id } });
    if (!bill) fail(404, 'ไม่พบบิล');
    if (bill.status === 'CANCELLED') fail(409, 'บิลนี้ยกเลิกแล้ว');
    if (bill.version !== input.version) fail(409, 'บิลเปลี่ยนไป กรุณาแตะโต๊ะเพื่อโหลดใหม่');
    if (await tx.pos2BillChange.findFirst({ where: { billId: id, status: 'PENDING' } }))
      fail(409, 'มีคำขอรอแอดมินแล้ว');
    const change = await tx.pos2BillChange.create({
      data: { billId: id, requestedBy: actor, requestReason: input.reason },
    });
    // Touch the bill so concurrent payment and correction requests cannot both commit.
    await tx.pos2Bill.update({ where: { id }, data: { version: { increment: 1 } } });
    return { change };
  });
}

export async function resolveBillChange(db, actor, id, input) {
  return performOperation(db, actor, `RESOLVE_CHANGE:${id}`, input, async (tx) => {
    const change = await tx.pos2BillChange.findUnique({ where: { id } });
    if (!change || change.status !== 'PENDING') fail(409, 'คำขอนี้ดำเนินการแล้ว');
    const bill = await tx.pos2Bill.findUnique({ where: { id: change.billId } });
    if (!bill || bill.version !== input.version) fail(409, 'บิลเปลี่ยนไป กรุณาโหลดบิลใหม่');
    if (bill.status === 'CANCELLED') fail(409, 'บิลนี้ยกเลิกแล้ว');
    const items = correctedItems(bill.items, input.quantities);
    const totalSatang = totalOf(items);
    const differenceSatang = totalSatang - bill.totalSatang;
    if (bill.status === 'PAID' && differenceSatang !== 0 && input.settlement === 'NONE')
      fail(400, 'กรุณายืนยันวิธีคืนเงินหรือรับเงินเพิ่มจริง');
    if ((bill.status !== 'PAID' || differenceSatang === 0) && input.settlement !== 'NONE')
      fail(400, 'บิลนี้ไม่ต้องรับหรือคืนเงิน');
    const shift = bill.status === 'PAID' && differenceSatang !== 0 ? await requireShift(tx) : null;
    // Historical payment fields stay intact. Each signed settlement is recorded separately.
    const updated = await tx.pos2Bill.update({
      where: { id: bill.id },
      data: { items, totalSatang, version: { increment: 1 } },
    });
    const before = JSON.parse(JSON.stringify(bill));
    const after = JSON.parse(JSON.stringify(updated));
    const result = await tx.pos2BillChange.update({
      where: { id },
      data: {
        status: 'RESOLVED',
        shiftId: shift?.id ?? null,
        resolvedBy: actor,
        resolvedAt: new Date(),
        resolutionReason: input.reason,
        before,
        after,
        differenceSatang,
        settlement: input.settlement,
      },
    });
    await tx.auditLog.create({
      data: {
        actor,
        action: 'POS2_BILL_CORRECTED',
        details: {
          changeId: id,
          billId: bill.id,
          before,
          after,
          reason: input.reason,
          differenceSatang,
          settlement: input.settlement,
        },
      },
    });
    return { change: result, bill: updated };
  });
}

export function mountStaffBillChanges(router, db, run, parseBody) {
  router.post(
    '/bills/:id/change-requests',
    run(async (req, res) => {
      if (!z.string().uuid().safeParse(req.params.id).success) fail(404, 'ไม่พบบิล');
      const input = parseBody(requestChangeInput, req.body, res);
      if (input)
        res.status(201).json(await requestBillChange(db, req.pos2User.id, req.params.id, input));
    }),
  );
}

export function mountAdminBillChanges(app, db, run, parseBody, notify) {
  app.get(
    '/api/admin/pos2/bill-changes/count',
    run(async (_req, res) =>
      res.json({ count: await db.pos2BillChange.count({ where: { status: 'PENDING' } }) }),
    ),
  );
  app.get(
    '/api/admin/pos2/bill-changes',
    run(async (_req, res) => {
      const changes = await db.pos2BillChange.findMany({
        where: { status: 'PENDING' },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });
      const bills = await db.pos2Bill.findMany({
        where: { id: { in: changes.map((change) => change.billId) } },
      });
      res.json({
        changes: changes.map((change) => ({
          ...change,
          bill: bills.find((bill) => bill.id === change.billId),
        })),
      });
    }),
  );
  app.post(
    '/api/admin/pos2/bill-changes/:id/resolve',
    run(async (req, res) => {
      if (!z.string().uuid().safeParse(req.params.id).success) fail(404, 'ไม่พบคำขอ');
      const input = parseBody(resolveChangeInput, req.body, res);
      if (!input) return;
      const result = await resolveBillChange(db, req.admin.id, req.params.id, input);
      notify(result.bill.id);
      res.json(result);
    }),
  );
}
