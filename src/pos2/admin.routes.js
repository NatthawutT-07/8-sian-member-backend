import { mountReports } from './reports.js';
import { catalogInput, categoryInput } from './validation.js';
import { parseBody } from '../shared/http-validation.js';
import { fail } from './service.js';
import { z } from 'zod';
import { billChanges } from './changes.js';
import { mountAdminBillChanges } from './bill-changes.js';
import { mountAdminCancellations } from './cancellations.js';
import { catalogFields, presentCatalogItem, mountPos2AdminImages } from './images.js';

// These routes follow the existing Admin authentication, never a POS staff session.
export function mountPos2Admin(app, db) {
  const run = (handler) => async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ message: error.message });
      if (error.code === 'P2002')
        return res.status(409).json({ message: 'ชื่อนี้มีแล้ว กรุณาใช้ชื่ออื่น' });
      if (['P2025', 'P2003', 'P2034'].includes(error.code))
        return res.status(409).json({ message: 'ข้อมูลเปลี่ยนไป กรุณาโหลดใหม่' });
      next(error);
    }
  };
  mountAdminBillChanges(app, db, run, parseBody, (id) => billChanges(db).emit(id));
  mountAdminCancellations(app, db, run, parseBody);
  mountReports(app, db, run);
  const categories = () =>
    db.pos2Category.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  mountPos2AdminImages(app, db, run);
  async function catalogData(input, previous) {
    if (input.kind === 'MAIN') {
      if (input.categoryId) fail(400, 'แพ็กเกจหลักไม่ต้องเลือกหมวด Add-on');
      return { ...input, categoryId: null };
    }
    // Older clients omit categoryId. Preserve compatibility by choosing the first
    // category of the matching billing mode; new management UI always sends an ID.
    const previousCategory =
      input.categoryId === undefined && previous?.categoryId
        ? await db.pos2Category.findUnique({ where: { id: previous.categoryId } })
        : null;
    const matchingPrevious =
      previousCategory?.billingMode === (input.priceSatang === 0 ? 'FREE' : 'PAID');
    const category =
      input.categoryId === undefined
        ? matchingPrevious
          ? previousCategory
          : await db.pos2Category.findFirst({
              where: { active: true, billingMode: input.priceSatang === 0 ? 'FREE' : 'PAID' },
              orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
            })
        : input.categoryId
          ? await db.pos2Category.findUnique({ where: { id: input.categoryId } })
          : null;
    if (!category) fail(400, 'กรุณาเลือกหมวดหมู่เมนูรอง');
    if (category.billingMode === 'FREE' && input.priceSatang !== 0)
      fail(400, 'หมวดฟรีต้องมีราคา 0 บาท');
    if (category.billingMode === 'PAID' && input.priceSatang <= 0)
      fail(400, 'หมวดเสียเงินต้องกำหนดราคามากกว่า 0 บาท');
    return { ...input, categoryId: category.id };
  }
  async function checkParent(input) {
    if (!input.parentMainItemId) return;
    const parent = await db.pos2CatalogItem.findUnique({
      where: { id: input.parentMainItemId },
      select: { id: true, kind: true },
    });
    if (!parent || parent.kind !== 'MAIN') fail(400, 'หมวดหมู่ต้องผูกกับแพ็กเกจหลัก');
  }
  app.get(
    '/api/admin/pos2/catalog',
    run(async (_req, res) => {
      const [items, groups] = await Promise.all([
        db.pos2CatalogItem.findMany({
          select: catalogFields,
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        }),
        categories(),
      ]);
      res.json({ items: items.map(presentCatalogItem), categories: groups });
    }),
  );
  app.post(
    '/api/admin/pos2/catalog',
    run(async (req, res) => {
      const input = parseBody(catalogInput, req.body, res);
      if (input)
        res.status(201).json({
          item: presentCatalogItem(
            await db.pos2CatalogItem.create({
              data: await catalogData(input),
              select: catalogFields,
            }),
          ),
        });
    }),
  );
  app.put(
    '/api/admin/pos2/catalog/:id',
    run(async (req, res) => {
      const input = parseBody(catalogInput, req.body, res);
      if (!input) return;
      if (!z.string().uuid().safeParse(req.params.id).success) fail(400, 'รหัสเมนูไม่ถูกต้อง');
      const previous = await db.pos2CatalogItem.findUnique({
        where: { id: req.params.id },
        select: { id: true, kind: true, categoryId: true },
      });
      if (!previous) fail(404, 'ไม่พบเมนู');
      if (previous.kind !== input.kind) fail(400, 'เปลี่ยนประเภทไม่ได้ กรุณาสร้างเมนูใหม่');
      res.json({
        item: presentCatalogItem(
          await db.pos2CatalogItem.update({
            where: { id: req.params.id },
            data: await catalogData(input, previous),
            select: catalogFields,
          }),
        ),
      });
    }),
  );
  app.get(
    '/api/admin/pos2/categories',
    run(async (_req, res) => res.json({ categories: await categories() })),
  );
  app.post(
    '/api/admin/pos2/categories',
    run(async (req, res) => {
      const input = parseBody(categoryInput, req.body, res);
      if (!input) return;
      await checkParent(input);
      res.status(201).json({ category: await db.pos2Category.create({ data: input }) });
    }),
  );
  app.put(
    '/api/admin/pos2/categories/:id',
    run(async (req, res) => {
      const input = parseBody(categoryInput, req.body, res);
      if (!input) return;
      if (!z.string().uuid().safeParse(req.params.id).success) fail(400, 'รหัสหมวดหมู่ไม่ถูกต้อง');
      const previous = await db.pos2Category.findUnique({ where: { id: req.params.id } });
      if (!previous) fail(404, 'ไม่พบหมวดหมู่');
      if (previous.billingMode !== input.billingMode)
        fail(400, 'เปลี่ยนวิธีคิดเงินไม่ได้ กรุณาสร้างหมวดใหม่');
      await checkParent(input);
      res.json({
        category: await db.pos2Category.update({ where: { id: previous.id }, data: input }),
      });
    }),
  );
}
