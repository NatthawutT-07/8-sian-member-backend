-- Additive POS2 tables. Existing POS1 data and migrations remain unchanged.
CREATE TABLE "Pos2CatalogItem" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('MAIN', 'ADDON')),
  "priceSatang" INTEGER NOT NULL DEFAULT 0 CHECK ("priceSatang" BETWEEN 0 AND 100000000),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Pos2CatalogItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Pos2CatalogItem_kind_active_sortOrder_idx" ON "Pos2CatalogItem"("kind", "active", "sortOrder");

CREATE TABLE "Pos2StaffSession" (
  "tokenHash" TEXT NOT NULL,
  "adminId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Pos2StaffSession_pkey" PRIMARY KEY ("tokenHash"),
  CONSTRAINT "Pos2StaffSession_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "Admin"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "Pos2StaffSession_expiresAt_idx" ON "Pos2StaffSession"("expiresAt");

CREATE TABLE "Pos2Bill" (
  "id" TEXT NOT NULL,
  "receiptNumber" TEXT NOT NULL,
  "tableLabel" TEXT NOT NULL,
  "activeTable" TEXT,
  "orderToken" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN', 'PAID')),
  "items" JSONB NOT NULL,
  "totalSatang" INTEGER NOT NULL CHECK ("totalSatang" >= 0),
  "version" INTEGER NOT NULL DEFAULT 0,
  "openedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paidAt" TIMESTAMP(3),
  "paidBy" TEXT,
  "paymentMethod" TEXT,
  "receivedSatang" INTEGER,
  "changeSatang" INTEGER,
  CONSTRAINT "Pos2Bill_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Pos2Bill_receiptNumber_key" ON "Pos2Bill"("receiptNumber");
CREATE UNIQUE INDEX "Pos2Bill_activeTable_key" ON "Pos2Bill"("activeTable");
CREATE UNIQUE INDEX "Pos2Bill_orderToken_key" ON "Pos2Bill"("orderToken");
CREATE INDEX "Pos2Bill_status_createdAt_idx" ON "Pos2Bill"("status", "createdAt");

CREATE TABLE "Pos2KitchenTicket" (
  "id" TEXT NOT NULL,
  "billId" TEXT NOT NULL,
  "items" JSONB NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'NEW' CHECK ("status" IN ('NEW', 'PREPARING', 'DONE')),
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "Pos2KitchenTicket_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Pos2KitchenTicket_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Pos2Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "Pos2KitchenTicket_status_createdAt_idx" ON "Pos2KitchenTicket"("status", "createdAt");
CREATE INDEX "Pos2KitchenTicket_billId_idx" ON "Pos2KitchenTicket"("billId");

CREATE TABLE "Pos2Operation" (
  "key" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Pos2Operation_pkey" PRIMARY KEY ("key")
);

-- Initial package prices are editable in the POS2 management page.
INSERT INTO "Pos2CatalogItem" ("id", "name", "kind", "priceSatang", "sortOrder", "updatedAt") VALUES
('20000000-0000-4000-8000-000000000001', 'หมูกระทะ', 'MAIN', 19900, 1, CURRENT_TIMESTAMP),
('20000000-0000-4000-8000-000000000002', 'ทะเลเผา', 'MAIN', 29900, 2, CURRENT_TIMESTAMP);
