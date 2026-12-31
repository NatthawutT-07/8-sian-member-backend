import { z } from 'zod';
import { fail, performOperation } from './service.js';

export function summarize(bills, changes = []) {
  const result = {
    count: bills.length,
    cashBillCount: 0,
    transferBillCount: 0,
    mixedBillCount: 0,
    totalSatang: 0,
    cashSatang: 0,
    transferSatang: 0,
    cashReceivedSatang: 0,
    cashChangeSatang: 0,
    cashAdjustmentSatang: 0,
    adjustmentSatang: 0,
  };
  for (const bill of bills) {
    const total = bill.paidTotalSatang ?? bill.totalSatang;
    // Use the original payment. Later settlements belong to the shift that handled them.
    const transfer = bill.paymentMethod === 'TRANSFER' ? total : (bill.transferSatang ?? 0);
    const cash = total - transfer;
    const mixed = transfer > 0 && cash > 0;
    if (mixed) result.mixedBillCount++;
    if (cash > 0 || bill.paymentMethod === 'CASH') result.cashBillCount++;
    if (transfer > 0 || bill.paymentMethod === 'TRANSFER') result.transferBillCount++;
    result.totalSatang += total;
    result.transferSatang += transfer;
    result.cashSatang += cash;
    result.cashReceivedSatang += (bill.receivedSatang ?? total) - transfer;
    result.cashChangeSatang += bill.changeSatang ?? 0;
  }
  for (const change of changes) {
    if (!['CASH', 'TRANSFER'].includes(change.settlement)) continue;
    result.adjustmentSatang += change.differenceSatang;
    if (change.settlement === 'CASH') result.cashAdjustmentSatang += change.differenceSatang;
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

const paymentFields = {
  paymentMethod: true, paidTotalSatang: true, totalSatang: true,
  transferSatang: true, receivedSatang: true, changeSatang: true,
};
const settlementFields = { settlement: true, differenceSatang: true };

async function shiftSummary(db, id) {
  const [bills, changes] = await Promise.all([
    db.pos2Bill.findMany({ where: { shiftId: id, status: 'PAID' }, select: paymentFields }),
    db.pos2BillChange.findMany({ where: { shiftId: id, status: 'RESOLVED' }, select: settlementFields }),
  ]);
  return summarize(bills, changes);
}

export function mountShifts(router, db, run, parseBody) {
  router.get('/shift', run(async (_req, res) => {
    const state = await db.$transaction(async (tx) => {
      const shift = await tx.pos2Shift.findUnique({ where: { activeSlot: 'STORE' } });
      if (!shift) return { shift: null, summary: null };
      const summary = await shiftSummary(tx, shift.id);
      const openCount = await tx.pos2Bill.count({ where: { status: 'OPEN' } });
      return { shift, summary, openCount, expectedCashSatang: shift.openingCashSatang + summary.cashSatang };
    }, { isolationLevel: 'RepeatableRead' });
    res.json(state);
  }));
  const amount = z.number().int().min(0).max(100000000);
  for (const closing of [false, true]) {
    const schema = closing
      ? z.object({
          key: z.string().uuid(), shiftId: z.string().uuid(), version: z.number().int().nonnegative().optional(),
          countedCashSatang: amount, note: z.string().trim().max(500),
        }).strict()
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
        if (input.version !== undefined && shift.version !== input.version)
          fail(409, 'มีรายการใหม่ในกะ กรุณารีเฟรชยอดและตรวจเงินสดอีกครั้ง');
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
      db.pos2Bill.findMany({ where, select: paymentFields }),
      db.pos2BillChange.findMany({ where: { status: 'RESOLVED', resolvedAt: range, settlement: { in: ['CASH', 'TRANSFER'] } }, select: settlementFields }),
      db.pos2Bill.findMany({ where, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 20, take: 20 }),
      db.pos2Bill.count({ where }),
      db.pos2Bill.count({ where: { status: 'OPEN' } }),
      db.pos2Shift.findMany({ where: { openedAt: range }, orderBy: { openedAt: 'desc' }, take: 100 }),
    ]);
    res.json({ summary: summarize(payments, changes), bills, total, page, pages: Math.ceil(total / 20), openCount, shifts });
  }));
}
