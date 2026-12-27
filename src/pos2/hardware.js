import { z } from 'zod';
import { parseBody } from '../shared/http-validation.js';
import { fail } from './service.js';

export const printInput = z
  .object({
    key: z.string().uuid(),
    kind: z.enum(['BILL', 'ENTRY', 'RECEIPT', 'TEST']),
    billId: z.string().uuid().optional(),
  })
  .strict()
  .refine((data) => (data.kind === 'TEST' ? !data.billId : !!data.billId));
const resultInput = z.object({ status: z.enum(['SENT', 'FAILED', 'UNKNOWN']) }).strict();

export function mountPos2Hardware(router, db, run) {
  router.post(
    '/hardware/prints',
    run(async (req, res) => {
      const data = parseBody(printInput, req.body, res);
      if (!data) return;
      const bill = data.billId
        ? await db.pos2Bill.findUnique({ where: { id: data.billId } })
        : null;
      if (data.billId && !bill) fail(404, 'ไม่พบบิล');
      if (data.kind === 'ENTRY' && bill.status !== 'OPEN')
        fail(409, 'โต๊ะนี้ปิดบิลแล้ว ไม่สามารถพิมพ์ QR เดิม');
      if (data.kind === 'RECEIPT' && bill.status !== 'PAID')
        fail(409, 'กรุณารับชำระก่อนพิมพ์ใบเสร็จรับเงิน');
      try {
        const job = await db.pos2PrintJob.create({ data: { ...data, actor: req.pos2User.id } });
        res.status(201).json({ job, replayed: false });
      } catch (error) {
        if (error.code !== 'P2002') throw error;
        const job = await db.pos2PrintJob.findUnique({ where: { key: data.key } });
        if (
          !job ||
          job.actor !== req.pos2User.id ||
          job.kind !== data.kind ||
          job.billId !== (data.billId || null)
        ) {
          fail(409, 'รหัสงานพิมพ์ถูกใช้กับรายการอื่นแล้ว');
        }
        res.json({ job, replayed: true });
      }
    }),
  );
  router.patch(
    '/hardware/prints/:id',
    run(async (req, res) => {
      const data = parseBody(resultInput, req.body, res);
      if (!data) return;
      if (!z.string().uuid().safeParse(req.params.id).success) fail(404, 'ไม่พบงานพิมพ์');
      const job = await db.pos2PrintJob.findUnique({ where: { id: req.params.id } });
      if (!job || job.actor !== req.pos2User.id) fail(404, 'ไม่พบงานพิมพ์');
      if (req.pos2User.role === 'CHEF' && job.kind !== 'TEST')
        fail(403, 'บัญชีครัวไม่มีสิทธิ์แก้ไขงานพิมพ์บิล');
      if (job.status !== 'REQUESTED') {
        if (job.status !== data.status) fail(409, 'ผลของงานพิมพ์ถูกบันทึกแล้ว');
        return res.json({ job });
      }
      await db.pos2PrintJob.updateMany({
        where: { id: job.id, status: 'REQUESTED' },
        data: { status: data.status, completedAt: new Date() },
      });
      const saved = await db.pos2PrintJob.findUnique({ where: { id: job.id } });
      if (saved.status !== data.status) fail(409, 'ผลของงานพิมพ์ถูกบันทึกแล้ว');
      res.json({ job: saved });
    }),
  );
}
