import { imageBody, imageMime as sharedImageMime } from '../shared/menu-image.js';
export { imageBody };
import { randomUUID } from 'node:crypto';
import { orderingError } from './service.js';
import { invalidateOrderingMenu } from './menu-cache.js';
import { menuImage } from './image-cache.js';

export const menuFields = {
  id: true,
  zone: true,
  category: true,
  name: true,
  active: true,
  createdAt: true,
  imageVersion: true,
};
export const presentMenuItem = (item) => ({
  ...item,
  imageUrl: item.imageVersion ? `/api/ordering-images/${item.id}/${item.imageVersion}` : null,
});
export const imageMime = (bytes) =>
  sharedImageMime(bytes, (message) => orderingError(message, 400));

export function mountMenuImages(app, db, handler) {
  app.get(
    '/api/ordering-images/:id/:version',
    handler(async (req, res) => {
      const item = await menuImage(db, req.params.id, req.params.version);
      if (!item?.imageData || !['image/jpeg', 'image/png', 'image/webp'].includes(item.imageMime))
        throw orderingError('ไม่พบรูปอาหาร', 404);
      res.set('Content-Type', item.imageMime);
      res.set('Content-Disposition', 'inline');
      // Allow customer web origins configured by CORS, including split API/web domains.
      res.set('Cross-Origin-Resource-Policy', 'cross-origin');
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(Buffer.from(item.imageData));
    }),
  );
}

export function mountAdminMenuImages(app, db, handler) {
  app.put(
    '/api/admin/ordering-menu/:id/image',
    imageBody,
    handler(async (req, res) => {
      const mime = imageMime(req.body);
      const item = await db.$transaction(async (tx) => {
        const item = await tx.orderingMenuItem.update({
          where: { id: req.params.id },
          data: { imageData: req.body, imageMime: mime, imageVersion: randomUUID() },
          select: menuFields,
        });
        await tx.auditLog.create({
          data: {
            actor: req.admin.id,
            action: 'ORDERING_IMAGE_SAVED',
            details: { menuItemId: item.id, bytes: req.body.length },
          },
        });
        return item;
      });
      invalidateOrderingMenu(db);
      res.json(presentMenuItem(item));
    }),
  );
  app.delete(
    '/api/admin/ordering-menu/:id/image',
    handler(async (req, res) => {
      const item = await db.$transaction(async (tx) => {
        const item = await tx.orderingMenuItem.update({
          where: { id: req.params.id },
          data: { imageData: null, imageMime: null, imageVersion: null },
          select: menuFields,
        });
        await tx.auditLog.create({
          data: {
            actor: req.admin.id,
            action: 'ORDERING_IMAGE_REMOVED',
            details: { menuItemId: item.id },
          },
        });
        return item;
      });
      invalidateOrderingMenu(db);
      res.json(presentMenuItem(item));
    }),
  );
}
