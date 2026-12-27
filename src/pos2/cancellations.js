import { z } from 'zod';
import { fail, performOperation, totalOf } from './service.js';

const uuid = z.string().uuid();
const reasonText = z.string().trim().min(1).max(500);
export const cancellationInput = z
  .object({
    key: uuid,
    version: z.number().int().nonnegative(),
    scope: z.enum(['BILL', 'TICKET', 'ITEMS']),
    reason: reasonText,
    indexes: z.array(z.number().int().min(0).max(399)).max(400).default([]),
  })
  .strict()
  .refine(
    (input) =>
      input.scope !== 'ITEMS' ||
      (input.indexes.length > 0 && new Set(input.indexes).size === input.indexes.length),
  );
const reasonInput = z
  .object({ name: z.string().trim().min(1).max(100), active: z.boolean() })
  .strict();
const snapshot = (value) => JSON.parse(JSON.stringify(value));
const activeStatuses = ['NEW', 'PREPARING'];

// Remove only the original priced lines; QR orders awaiting completion are not billed yet.
export function subtractCancelledItems(billItems, cancelled) {
  const items = billItems.map((item) => ({ ...item }));
  for (const item of cancelled) {
    if (item.billingPending) continue;
    let remaining = item.quantity;
    for (let index = items.length - 1; index >= 0 && remaining > 0; index--) {
      const line = items[index];
      if (
        line.itemId !== item.itemId ||
        line.kind !== item.kind ||
        line.priceSatang !== item.priceSatang ||
        line.name !== item.name ||
        (line.categoryId || null) !== (item.categoryId || null)
      )
        continue;
      const quantity = Math.min(remaining, line.quantity);
      line.quantity -= quantity;
      remaining -= quantity;
    }
    if (remaining) fail(409, 'รายการในบิลเปลี่ยนไป กรุณาโหลดใหม่');
  }
  return items.filter((item) => item.quantity > 0);
}

export async function cancelKitchen(db, actor, ticketId, input) {
  return performOperation(db, actor, `CANCEL_KITCHEN:${ticketId}`, input, async (tx) => {
    const ticket = await tx.pos2KitchenTicket.findUnique({ where: { id: ticketId } });
    if (!ticket || !activeStatuses.includes(ticket.status))
      fail(409, 'คิวนี้ดำเนินการแล้ว กรุณาโหลดใหม่');
    const bill = await tx.pos2Bill.findUnique({ where: { id: ticket.billId } });
    if (!bill || bill.status !== 'OPEN' || bill.version !== input.version)
      fail(409, 'บิลเปลี่ยนไปหรือปิดแล้ว กรุณาโหลดใหม่');
    const tickets =
      input.scope === 'BILL'
        ? await tx.pos2KitchenTicket.findMany({ where: { billId: bill.id } })
        : [ticket];
    if (input.scope === 'ITEMS' && input.indexes.some((index) => index >= ticket.items.length))
      fail(409, 'รายการอาหารเปลี่ยนไป กรุณาโหลดใหม่');
    const cancelled =
      input.scope === 'BILL'
        ? bill.items
        : ticket.items.filter(
            (_item, index) => input.scope === 'TICKET' || input.indexes.includes(index),
          );
    const items = input.scope === 'BILL' ? [] : subtractCancelledItems(bill.items, cancelled);
    const updated = await tx.pos2Bill.update({
      where: { id: bill.id },
      data: {
        items,
        totalSatang: totalOf(items),
        version: { increment: 1 },
        ...(input.scope === 'BILL' ? { status: 'CANCELLED', activeTable: null } : {}),
      },
    });
    if (input.scope === 'BILL') {
      await tx.pos2BillChange.updateMany({
        where: { billId: bill.id, status: 'PENDING' },
        data: {
          status: 'RESOLVED',
          resolvedBy: actor,
          resolvedAt: new Date(),
          resolutionReason: `ยกเลิกทั้งบิลจากครัว: ${input.reason}`,
          before: snapshot(bill),
          after: snapshot(updated),
          differenceSatang: -bill.totalSatang,
          settlement: 'NONE',
        },
      });
    }
    for (const entry of tickets) {
      if (entry.status === 'CANCELLED') continue;
      const remaining =
        input.scope === 'ITEMS'
          ? entry.items.filter((_item, index) => !input.indexes.includes(index))
          : [];
      await tx.pos2KitchenTicket.update({
        where: { id: entry.id },
        data: {
          // Retain original contents for fully cancelled tickets; partial details are in the log.
          items: remaining.length ? remaining : entry.items,
          status: remaining.length ? entry.status : 'CANCELLED',
          completedAt: remaining.length ? entry.completedAt : new Date(),
        },
      });
    }
    const cancellation = await tx.pos2Cancellation.create({
      data: {
        billId: bill.id,
        ticketId,
        scope: input.scope,
        reason: input.reason,
        actor,
        tableLabel: bill.tableLabel,
        items: snapshot(
          input.scope === 'BILL'
            ? { billed: bill.items, tickets: tickets.filter((t) => t.status !== 'CANCELLED') }
            : cancelled,
        ),
        before: snapshot(bill),
        after: snapshot(updated),
      },
    });
    await tx.auditLog.create({
      data: {
        actor,
        action: 'POS2_KITCHEN_CANCELLED',
        details: {
          cancellationId: cancellation.id,
          billId: bill.id,
          ticketId,
          scope: input.scope,
          reason: input.reason,
        },
      },
    });
    return { bill: updated, cancellation };
  });
}

export function mountKitchenCancellations(router, db, run, parseBody, notify) {
  router.get(
    '/kitchen/reasons',
    run(async (_req, res) => {
      res.json({
        reasons: await db.pos2CancellationReason.findMany({
          where: { active: true },
          orderBy: { createdAt: 'asc' },
        }),
      });
    }),
  );
  router.post(
    '/kitchen/:id/cancel',
    run(async (req, res) => {
      if (!uuid.safeParse(req.params.id).success) fail(404, 'ไม่พบคิว');
      const input = parseBody(cancellationInput, req.body, res);
      if (!input) return;
      const result = await cancelKitchen(db, req.pos2User.id, req.params.id, input);
      notify(result.bill.id);
      res.json(result);
    }),
  );
}

export function mountAdminCancellations(app, db, run, parseBody) {
  app.get(
    '/api/admin/pos2/cancellations',
    run(async (_req, res) => {
      const cancellations = await db.pos2Cancellation.findMany({
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      const users = await db.posUser.findMany({
        where: { id: { in: [...new Set(cancellations.map((c) => c.actor))] } },
        select: { id: true, username: true },
      });
      res.json({
        cancellations: cancellations.map((c) => ({
          ...c,
          actorName: users.find((user) => user.id === c.actor)?.username || c.actor,
        })),
      });
    }),
  );
  app.get(
    '/api/admin/pos2/cancellation-reasons',
    run(async (_req, res) => {
      res.json({
        reasons: await db.pos2CancellationReason.findMany({ orderBy: { createdAt: 'asc' } }),
      });
    }),
  );
  app.post(
    '/api/admin/pos2/cancellation-reasons',
    run(async (req, res) => {
      const input = parseBody(reasonInput, req.body, res);
      if (input)
        res.status(201).json({ reason: await db.pos2CancellationReason.create({ data: input }) });
    }),
  );
  app.put(
    '/api/admin/pos2/cancellation-reasons/:id',
    run(async (req, res) => {
      if (!uuid.safeParse(req.params.id).success) fail(404, 'ไม่พบเหตุผล');
      const input = parseBody(reasonInput, req.body, res);
      if (input)
        res.json({
          reason: await db.pos2CancellationReason.update({
            where: { id: req.params.id },
            data: input,
          }),
        });
    }),
  );
}
