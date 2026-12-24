import { catalogInput } from './validation.js';
import { parseBody } from '../shared/http-validation.js';
import { z } from 'zod';

// Mount after /api/admin authentication. Catalog changes remain owner-only.
export function mountPos2Admin(app, db) {
  app.get('/api/admin/pos2/catalog', async (_req, res) => {
    res.json({
      items: await db.pos2CatalogItem.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
    });
  });
  app.post('/api/admin/pos2/catalog', async (req, res) => {
    const input = parseBody(catalogInput, req.body, res);
    if (input) res.status(201).json({ item: await db.pos2CatalogItem.create({ data: input }) });
  });
  app.put('/api/admin/pos2/catalog/:id', async (req, res) => {
    const input = parseBody(catalogInput, req.body, res);
    if (!input) return;
    if (!z.string().uuid().safeParse(req.params.id).success)
      return res.status(400).json({ message: 'รหัสเมนูไม่ถูกต้อง' });
    const previous = await db.pos2CatalogItem.findUnique({ where: { id: req.params.id } });
    if (!previous) return res.status(404).json({ message: 'ไม่พบเมนู' });
    if (previous.kind !== input.kind)
      return res.status(400).json({ message: 'เปลี่ยนประเภทไม่ได้ กรุณาสร้างเมนูใหม่' });
    res.json({
      item: await db.pos2CatalogItem.update({ where: { id: req.params.id }, data: input }),
    });
  });
}
