import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { imageBody, imageMime } from '../shared/menu-image.js';
import { fail } from './service.js';

import { catalogFields, presentCatalogItem } from './catalog.js';
export { catalogFields, presentCatalogItem };

const caches = new WeakMap();
const MAX_BYTES = 12 * 1024 * 1024,
  MAX_ITEMS = 64,
  TTL = 5 * 60000;
function cacheFor(db) {
  if (!caches.has(db))
    caches.set(db, { entries: new Map(), pending: new Map(), bytes: 0, generation: 0 });
  return caches.get(db);
}
function invalidate(db, id) {
  const cache = cacheFor(db);
  cache.generation++;
  for (const [key, value] of cache.entries)
    if (key.startsWith(id + '/')) {
      cache.entries.delete(key);
      cache.bytes -= value.bytes;
    }
}
async function loadImage(db, id, version) {
  const cache = cacheFor(db),
    key = id + '/' + version;
  const hit = cache.entries.get(key);
  if (hit?.expires > Date.now()) {
    cache.entries.delete(key);
    cache.entries.set(key, hit);
    return hit.item;
  }
  if (hit) {
    cache.entries.delete(key);
    cache.bytes -= hit.bytes;
  }
  if (cache.pending.has(key)) return cache.pending.get(key);
  const generation = cache.generation;
  const pending = (async () => {
    const item = await db.pos2CatalogItem.findFirst({
      where: { id, imageVersion: version },
      select: { imageData: true, imageMime: true },
    });
    if (item?.imageData && generation === cache.generation) {
      const bytes = item.imageData.length;
      while (
        cache.entries.size &&
        (cache.bytes + bytes > MAX_BYTES || cache.entries.size >= MAX_ITEMS)
      ) {
        const oldest = cache.entries.keys().next().value;
        cache.bytes -= cache.entries.get(oldest).bytes;
        cache.entries.delete(oldest);
      }
      if (bytes <= MAX_BYTES) {
        cache.entries.set(key, { item, bytes, expires: Date.now() + TTL });
        cache.bytes += bytes;
      }
    }
    return item;
  })();
  cache.pending.set(key, pending);
  try {
    return await pending;
  } finally {
    cache.pending.delete(key);
  }
}
export function mountPos2MenuImages(router, db, run) {
  router.get(
    '/menu-images/:id/:version',
    run(async (req, res) => {
      if (
        !z.string().uuid().safeParse(req.params.id).success ||
        !z.string().uuid().safeParse(req.params.version).success
      )
        fail(404, 'ไม่พบรูปเมนู');
      const item = await loadImage(db, req.params.id, req.params.version);
      if (!item?.imageData || !['image/jpeg', 'image/png', 'image/webp'].includes(item.imageMime))
        fail(404, 'ไม่พบรูปเมนู');
      res.set({
        'Content-Type': item.imageMime,
        'Content-Disposition': 'inline',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      res.send(Buffer.from(item.imageData));
    }),
  );
}
export function mountPos2AdminImages(app, db, run) {
  async function update(req, res, remove) {
    if (!z.string().uuid().safeParse(req.params.id).success) fail(404, 'ไม่พบเมนู');
    const mime = remove ? null : imageMime(req.body);
    const item = await db.$transaction(async (tx) => {
      const saved = await tx.pos2CatalogItem.update({
        where: { id: req.params.id },
        data: {
          imageData: remove ? null : req.body,
          imageMime: mime,
          imageVersion: remove ? null : randomUUID(),
        },
        select: catalogFields,
      });
      await tx.auditLog.create({
        data: {
          actor: req.admin.id,
          action: remove ? 'POS2_IMAGE_REMOVED' : 'POS2_IMAGE_SAVED',
          details: { menuItemId: saved.id, bytes: remove ? 0 : req.body.length },
        },
      });
      return saved;
    });
    invalidate(db, item.id);
    res.json({ item: presentCatalogItem(item) });
  }
  app.put(
    '/api/admin/pos2/catalog/:id/image',
    imageBody,
    run((req, res) => update(req, res, false)),
  );
  app.delete(
    '/api/admin/pos2/catalog/:id/image',
    run((req, res) => update(req, res, true)),
  );
}
