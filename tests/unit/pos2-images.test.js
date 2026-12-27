import test from 'node:test';
import assert from 'node:assert/strict';
import { imageMime } from '../../src/shared/menu-image.js';
import { catalogFields, presentCatalogItem } from '../../src/pos2/catalog.js';

test('POS2 photo validation refuses scripts, empty and oversized uploads', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1kAAAAASUVORK5CYII=',
    'base64',
  );
  assert.equal(imageMime(png), 'image/png');
  for (const bytes of [
    undefined,
    Buffer.alloc(0),
    Buffer.from('<svg onload="alert(1)"/>'),
    Buffer.alloc(2 * 1024 * 1024 + 1),
  ])
    assert.throws(() => imageMime(bytes), { status: 400 });
});
test('POS2 catalog includes a versioned URL but never photo bytes in menu/order reads', () => {
  const item = presentCatalogItem({
    id: 'menu',
    imageVersion: 'v1',
    imageData: Buffer.from('not-public-json'),
    imageMime: 'image/png',
  });
  assert.equal(item.imageUrl, '/api/pos2/menu-images/menu/v1');
  assert.equal('imageData' in item, false);
  assert.equal('imageMime' in item, false);
  assert.equal('imageData' in catalogFields, false);
  assert.equal(presentCatalogItem({ id: 'menu', imageVersion: null }).imageUrl, null);
});
