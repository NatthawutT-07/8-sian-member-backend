import { mountShifts } from './reports.js';
import { checkPos2Readiness, pos2AvailabilityError } from './availability.js';
import { billChanges } from './changes.js';
import { mountStaffBillChanges } from './bill-changes.js';
import { mountKitchenCancellations } from './cancellations.js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { parseBody } from '../shared/http-validation.js';
import { mountPos2Auth } from './auth.js';
import { mountPos2Hardware } from './hardware.js';
import { catalogFields, presentCatalogItem, mountPos2MenuImages } from './images.js';
import { openBillInput, addItemsInput, paymentInput, ticketInput } from './validation.js';
import {
  fail,
  openBill,
  addItems,
  payBill,
  totalOf,
  advanceTicket,
  eligibleCatalogItem,
} from './service.js';

const idInput = z.string().uuid();
const publicBill = (bill) => ({
  id: bill.id,
  tableLabel: bill.tableLabel,
  status: bill.status,
  version: bill.version,
  items: bill.items,
  totalSatang: bill.totalSatang,
  packageSatang: totalOf(bill.items.filter((item) => item.kind === 'MAIN')),
  addonSatang: totalOf(bill.items.filter((item) => item.kind === 'ADDON')),
});

export async function mountPos2(app, db, config) {
  const router = Router();
  const changes = billChanges(db);
  const run = (handler) => async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error.status) {
        if (error.retryAfter) res.set('Retry-After', String(error.retryAfter));
        return res
          .status(error.status)
          .json({
            message: error.message,
            ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
          });
      }
      if (['P2002', 'P2025', 'P2034'].includes(error.code)) {
        return res.status(409).json({ message: 'ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดใหม่' });
      }
      next(error);
    }
  };
  router.get('/status', (_req, res) => res.json({ pos: 'pos2', status: 'ready' }));
  router.get('/health', async (_req, res) => {
    try {
      await checkPos2Readiness(db);
      res.json({ pos: 'pos2', status: 'ready' });
    } catch (error) {
      console.error('POS2 readiness failed:', error.code || error.name);
      res.status(503).json({
        pos: 'pos2',
        status: 'unavailable',
        ...(pos2AvailabilityError(error) || {
          code: 'POS2_UNAVAILABLE',
          message: 'ระบบ POS V2 ยังไม่พร้อมใช้งาน กรุณาแจ้งผู้ดูแลระบบ',
        }),
      });
    }
  });
  router.use(
    '/menu-images',
    rateLimit({ windowMs: 60000, limit: 6000, standardHeaders: 'draft-8', legacyHeaders: false }),
  );
  mountPos2MenuImages(router, db, run);
  // Customer polling shares the restaurant Wi-Fi IP; keep it out of the staff quota.
  router.use(
    '/order',
    rateLimit({
      windowMs: 60000,
      limit: 1200,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { message: 'เรียกดูเมนูบ่อยเกินไป กรุณารอสักครู่' },
    }),
  );
  const findPublicBill = async (token) => {
    if (!/^[a-f0-9]{64}$/.test(token)) fail(404, 'ไม่พบรหัสสั่งอาหารนี้');
    const bill = await db.pos2Bill.findUnique({ where: { orderToken: token } });
    if (!bill || bill.status !== 'OPEN') fail(410, 'โต๊ะนี้ปิดบิลแล้วหรือรหัสไม่ถูกต้อง');
    return bill;
  };
  router.use(
    '/order/:token',
    rateLimit({
      windowMs: 60000,
      limit: 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: (req) => req.method !== 'GET',
      keyGenerator: (req) =>
        /^[a-f0-9]{64}$/.test(req.params.token) ? req.params.token : 'invalid-pos2-token',
      message: { message: 'เรียกดูข้อมูลบ่อยเกินไป กรุณารอสักครู่', retryAfter: 60 },
    }),
  );
  router.get(
    '/order/:token/events',
    run(async (req, res) => {
      const bill = await findPublicBill(req.params.token);
      if (changes.listenerCount(bill.id) >= 40)
        throw Object.assign(
          new Error('มีหน้าสั่งอาหารเปิดอยู่มากเกินไป กรุณาปิดหน้าที่ซ้ำแล้วลองใหม่'),
          { status: 429, retryAfter: 30 },
        );
      res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      const notify = () => res.write('event: changed\ndata: {}\n\n');
      changes.on(bill.id, notify);
      notify();
      const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 25000);
      res.on('close', () => {
        clearInterval(heartbeat);
        changes.off(bill.id, notify);
      });
    }),
  );
  router.get(
    '/order/:token',
    run(async (req, res) => {
      const bill = await findPublicBill(req.params.token);
      const [catalog, tickets] = await Promise.all([
        db.pos2CatalogItem.findMany({
          where: { active: true, kind: 'ADDON' },
          select: catalogFields,
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        }),
        db.pos2KitchenTicket.findMany({
          where: { billId: bill.id },
          orderBy: { createdAt: 'desc' },
          take: 100,
          select: {
            id: true,
            queueNumber: true,
            items: true,
            note: true,
            status: true,
            createdAt: true,
          },
        }),
      ]);
      const mainItemIds = bill.items
        .filter((item) => item.kind === 'MAIN')
        .map((item) => item.itemId);
      res.json({
        bill: publicBill(bill),
        catalog: catalog
          .filter((item) => eligibleCatalogItem(item, mainItemIds))
          .map(presentCatalogItem),
        tickets,
      });
    }),
  );
  router.post(
    '/order/:token/items',
    rateLimit({
      windowMs: 60000,
      limit: 12,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator: (req) =>
        /^[a-f0-9]{64}$/.test(req.params.token) ? req.params.token : 'invalid-pos2-token',
      message: { message: 'ส่งรายการบ่อยเกินไป กรุณารอสักครู่' },
    }),
    run(async (req, res) => {
      const input = parseBody(addItemsInput, req.body, res);
      if (!input) return;
      const bill = await findPublicBill(req.params.token);
      const result = await addItems(db, `customer:${bill.id}`, bill.id, input, true);
      changes.emit(result.bill.id);
      res.json({ bill: publicBill(result.bill) });
    }),
  );

  await mountPos2Auth(router, db, config);
  mountPos2Hardware(router, db, run);
  mountShifts(router, db, run, parseBody);
  router.get(
    '/catalog',
    run(async (_req, res) => {
      res.json({
        items: (
          await db.pos2CatalogItem.findMany({
            select: catalogFields,
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          })
        ).map(presentCatalogItem),
      });
    }),
  );
  mountStaffBillChanges(router, db, run, parseBody);
  mountKitchenCancellations(router, db, run, parseBody, (id) => changes.emit(id));
  const ownerOnly = (_req, res) =>
    res.status(403).json({ message: 'จัดการเมนูผ่านหลังบ้านแอดมินเท่านั้น' });
  router.post('/catalog', ownerOnly);
  router.put('/catalog/:id', ownerOnly);
  router.get(
    '/bills',
    run(async (req, res) => {
      const status = req.query.status === 'PAID' ? 'PAID' : 'OPEN';
      const bills = await db.pos2Bill.findMany({
        where: { status },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      res.json({ bills });
    }),
  );
  router.get(
    '/bills/:id',
    run(async (req, res) => {
      if (!idInput.safeParse(req.params.id).success) fail(404, 'ไม่พบบิล');
      const bill = await db.pos2Bill.findUnique({ where: { id: req.params.id } });
      if (!bill) fail(404, 'ไม่พบบิล');
      const tickets = await db.pos2KitchenTicket.findMany({
        where: { billId: bill.id },
        orderBy: { createdAt: 'desc' },
      });
      const billChanges = await db.pos2BillChange.findMany({
        where: { billId: bill.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          requestReason: true,
          resolutionReason: true,
          createdAt: true,
          resolvedAt: true,
          differenceSatang: true,
          settlement: true,
        },
      });
      res.json({
        bill: {
          ...bill,
          adjustments: billChanges.filter(
            (change) => change.status === 'RESOLVED' && change.settlement !== 'NONE',
          ),
        },
        tickets,
        changes: billChanges,
      });
    }),
  );
  router.post(
    '/bills',
    run(async (req, res) => {
      const input = parseBody(openBillInput, req.body, res);
      if (input) res.status(201).json(await openBill(db, req.pos2User.id, input));
    }),
  );
  for (const [path, schema, action] of [
    ['items', addItemsInput, addItems],
    ['pay', paymentInput, payBill],
  ]) {
    router.post(
      `/bills/:id/${path}`,
      run(async (req, res) => {
        if (!idInput.safeParse(req.params.id).success) fail(404, 'ไม่พบบิล');
        const input = parseBody(schema, req.body, res);
        if (input) {
          const result = await action(db, req.pos2User.id, req.params.id, input);
          changes.emit(result.bill.id);
          res.json(result);
        }
      }),
    );
  }
  router.get(
    '/kitchen',
    run(async (_req, res) => {
      const tickets = await db.pos2KitchenTicket.findMany({
        where: { status: { in: ['NEW', 'PREPARING'] }, bill: { status: 'OPEN' } },
        orderBy: { queueNumber: 'asc' },
        take: 100,
        include: { bill: { select: { tableLabel: true, version: true } } },
      });
      // Keep photo versions separate from ticket snapshots and local checklist keys.
      const ids = new Set(tickets.flatMap(ticket => ticket.items.map(item => item.itemId)));
      const photos = ids.size
        ? await db.pos2CatalogItem.findMany({
            where: { id: { in: [...ids] }, imageVersion: { not: null } },
            select: { id: true, imageVersion: true },
          })
        : [];
      const imageUrls = Object.fromEntries(
        photos.map(item => [item.id, presentCatalogItem(item).imageUrl]),
      );
      res.json({ tickets, imageUrls });
    }),
  );
  router.patch(
    '/kitchen/:id',
    run(async (req, res) => {
      const input = parseBody(ticketInput, req.body, res);
      if (!input) return;
      if (!idInput.safeParse(req.params.id).success) fail(404, 'ไม่พบรายการครัว');
      const billId = await advanceTicket(db, req.params.id, input.status);
      changes.emit(billId);

      res.json({ message: 'อัปเดตงานครัวแล้ว' });
    }),
  );
  app.use('/api/pos2', router);
}
