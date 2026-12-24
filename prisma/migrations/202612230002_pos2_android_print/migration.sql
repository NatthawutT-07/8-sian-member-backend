CREATE TABLE "Pos2PrintJob" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('BILL', 'TEST')),
  "billId" TEXT,
  "actor" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'REQUESTED' CHECK ("status" IN ('REQUESTED', 'SENT', 'FAILED', 'UNKNOWN')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "Pos2PrintJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Pos2PrintJob_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Pos2Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Pos2PrintJob_key_key" ON "Pos2PrintJob"("key");
CREATE INDEX "Pos2PrintJob_billId_createdAt_idx" ON "Pos2PrintJob"("billId", "createdAt");
