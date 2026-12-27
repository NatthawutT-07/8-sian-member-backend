CREATE TABLE "Pos2BillChange" (
  "id" TEXT NOT NULL,
  "billId" TEXT NOT NULL,
  "requestedBy" TEXT NOT NULL,
  "requestReason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedBy" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "resolutionReason" TEXT,
  "before" JSONB,
  "after" JSONB,
  "differenceSatang" INTEGER,
  "settlement" TEXT,
  CONSTRAINT "Pos2BillChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Pos2BillChange_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Pos2Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Pos2BillChange_status_check" CHECK ("status" IN ('PENDING', 'RESOLVED'))
);
CREATE INDEX "Pos2BillChange_status_createdAt_idx" ON "Pos2BillChange"("status", "createdAt");
CREATE INDEX "Pos2BillChange_billId_idx" ON "Pos2BillChange"("billId");
CREATE UNIQUE INDEX "Pos2BillChange_one_pending" ON "Pos2BillChange"("billId") WHERE "status" = 'PENDING';
