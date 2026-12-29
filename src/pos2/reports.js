import { z } from 'zod';
import { fail, performOperation } from './service.js';

export function summarize(bills, changes = []) {
  const result = { count: bills.length, totalSatang: 0, cashSatang: 0, transferSatang: 0, adjustmentSatang: 0 };
  for (const bill of bills) {
    const total = bill.paidTotalSatang ?? bill.totalSatang;
    result.totalSatang += total;
    result.transferSatang += bill.transferSatang;
    result.cashSatang += total - bill.transferSatang;
  }
  for (const change of changes) {
    if (!['CASH', 'TRANSFER'].includes(change.settlement)) continue;
    result.adjustmentSatang += change.differenceSatang;
    result.totalSatang += change.differenceSatang;
    result[change.settlement === 'CASH' ? 'cashSatang' : 'transferSatang'] += change.differenceSatang;
  }
  return result;
}

export async function requireShift(tx) {
  const shift = await tx.pos2Shift.findUnique({ where: { activeSlot: 'STORE' } });
  if (!shift) fail(409, 'กรุณาเปิดกะก่อนทำรายการ');
  await tx.pos2Shift.update({ where: { id: shift.id }, data: { version: { increment: 1 } } });
  return shift;
}

async function shiftSummary(db, id) {
  const [bills, changes] = await Promise.all([
    db.pos2Bill.findMany({ where: { shiftId: id, status: 'PAID' } }),
    db.pos2BillChange.findMany({ where: { shiftId: id, status: 'RESOLVED' } }),
  ]);
  return summarize(bills, changes);
}

export function mountShifts(router, db, run, parseBody) {
  router.get('/shift', run(async (_req, res) => {
    const shift = await db.pos2Shift.findUnique({ where: { activeSlot: 'STORE' } });
    res.json({ shift, summary: shift ? await shiftSummary(db, shift.id) : null });
  }));
  const amount = z.number().int().min(0).max(100000000);
  for (const closing of [false, true]) {
    const schema = closing
      ? z.object({ key: z.string().uuid(), shiftId: z.string().uuid(), countedCashSatang: amount, note: z.string().trim().max(500) }).strict()
      : z.object({ key: z.string().uuid(), openingCashSatang: amount }).strict();
    router.post(`/shift/${closing ? 'close' : 'open'}`, run(async (req, res) => {
      const input = parseBody(schema, req.body, res);
      if (!input) return;
      res.json(await performOperation(db, req.pos2User.id, closing ? 'SHIFT_CLOSE' : 'SHIFT_OPEN', input, async (tx) => {
        if (!closing) {
          if (await tx.pos2Shift.findUnique({ where: { activeSlot: 'STORE' } })) fail(409, 'มีกะเปิดอยู่แล้ว');
          return { shift: await tx.pos2Shift.create({ data: { activeSlot: 'STORE', openedBy: req.pos2User.id, openingCashSatang: input.openingCashSatang } }) };
        }
        const shift = await requireShift(tx);
        if (shift.id !== input.shiftId) fail(409, 'กะเปลี่ยนไป กรุณาโหลดใหม่');
        if (await tx.pos2Bill.count({ where: { status: 'OPEN' } })) fail(409, 'ยังมีบิลเปิดอยู่ กรุณาปิดบิลทั้งหมดก่อนปิดกะ');
        const summary = await shiftSummary(tx, shift.id);
        const expectedCashSatang = shift.openingCashSatang + summary.cashSatang;
        return { summary, shift: await tx.pos2Shift.update({ where: { id: shift.id }, data: {
          activeSlot: null, closedAt: new Date(), closedBy: req.pos2User.id,
          countedCashSatang: input.countedCashSatang, expectedCashSatang,
          cashDifferenceSatang: input.countedCashSatang - expectedCashSatang, note: input.note, summary,
        } }) };
      }));
    }));
  }
}

export function reportRange(from, to) {
  const valid = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (!valid(from) || !valid(to) || from > to) fail(400, 'ช่วงวันที่ไม่ถูกต้อง');
  const gte = new Date(`${from}T00:00:00+07:00`);
  const lt = new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 86400000);
  if (lt - gte > 366 * 86400000) fail(400, 'เลือกช่วงวันที่ไม่เกิน 366 วัน');
  return { gte, lt };
}

export function mountReports(app, db, run) {
  app.get('/api/admin/pos2/reports', run(async (req, res) => {
    const range = reportRange(req.query.from, req.query.to);
    const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
    const where = { status: 'PAID', paidAt: range };
    const [payments, changes, bills, total, openCount, shifts] = await Promise.all([
      db.pos2Bill.findMany({ where, select: { paidTotalSatang: true, totalSatang: true, transferSatang: true } }),
      db.pos2BillChange.findMany({ where: { status: 'RESOLVED', resolvedAt: range, settlement: { in: ['CASH', 'TRANSFER'] } } }),
      db.pos2Bill.findMany({ where, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 20, take: 20 }),
      db.pos2Bill.count({ where }),
      db.pos2Bill.count({ where: { status: 'OPEN' } }),
      db.pos2Shift.findMany({ where: { openedAt: range }, orderBy: { openedAt: 'desc' }, take: 100 }),
    ]);
    res.json({ summary: summarize(payments, changes), bills, total, page, pages: Math.ceil(total / 20), openCount, shifts });
  }));
}
