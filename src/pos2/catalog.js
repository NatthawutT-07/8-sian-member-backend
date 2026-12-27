// Never read image bytes when listing/pricing menus or creating bill snapshots.
export const catalogFields = {
  id: true,
  name: true,
  kind: true,
  priceSatang: true,
  active: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
  categoryId: true,
  category: true,
  imageVersion: true,
};
export function presentCatalogItem(item) {
  const { imageData, imageMime, ...fields } = item;
  return {
    ...fields,
    imageUrl: item.imageVersion ? `/api/pos2/menu-images/${item.id}/${item.imageVersion}` : null,
  };
}
