CREATE TABLE "Pos2Category" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "billingMode" TEXT NOT NULL CHECK ("billingMode" IN ('FREE', 'PAID')),
  "parentMainItemId" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Pos2Category_free_parent_check" CHECK ("billingMode" <> 'FREE' OR "parentMainItemId" IS NOT NULL),
  CONSTRAINT "Pos2Category_parentMainItemId_fkey" FOREIGN KEY ("parentMainItemId") REFERENCES "Pos2CatalogItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Pos2Category_name_key" ON "Pos2Category"("name");
CREATE INDEX "Pos2Category_active_sortOrder_idx" ON "Pos2Category"("active", "sortOrder");
ALTER TABLE "Pos2CatalogItem" ADD COLUMN "categoryId" TEXT;
ALTER TABLE "Pos2CatalogItem" ADD CONSTRAINT "Pos2CatalogItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Pos2Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Pos2CatalogItem_categoryId_idx" ON "Pos2CatalogItem"("categoryId");
-- Preserve all prices and bill/ticket snapshots. Only organize the current catalog.
INSERT INTO "Pos2Category" ("id", "name", "billingMode", "parentMainItemId", "sortOrder", "updatedAt")
SELECT '21000000-0000-4000-8000-000000000001', 'หมูกระทะ', 'FREE', "id", 1, CURRENT_TIMESTAMP
FROM "Pos2CatalogItem" WHERE "id" = '20000000-0000-4000-8000-000000000001' AND "kind" = 'MAIN';
INSERT INTO "Pos2Category" ("id", "name", "billingMode", "sortOrder", "updatedAt") VALUES
('21000000-0000-4000-8000-000000000002', 'เมนูพิเศษ', 'PAID', 2, CURRENT_TIMESTAMP),
('21000000-0000-4000-8000-000000000003', 'เครื่องดื่ม', 'PAID', 3, CURRENT_TIMESTAMP),
('21000000-0000-4000-8000-000000000004', 'ของหวาน', 'PAID', 4, CURRENT_TIMESTAMP);
UPDATE "Pos2CatalogItem" SET "categoryId" = '21000000-0000-4000-8000-000000000002' WHERE "kind" = 'ADDON' AND "priceSatang" > 0;
UPDATE "Pos2CatalogItem" SET "categoryId" = '21000000-0000-4000-8000-000000000001' WHERE "kind" = 'ADDON' AND "priceSatang" = 0
AND EXISTS (SELECT 1 FROM "Pos2Category" WHERE "id" = '21000000-0000-4000-8000-000000000001');
