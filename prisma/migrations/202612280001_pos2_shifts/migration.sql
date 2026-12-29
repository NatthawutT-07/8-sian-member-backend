CREATE TABLE "Pos2Shift" (
 "id" TEXT NOT NULL PRIMARY KEY, "activeSlot" TEXT, "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "openedBy" TEXT NOT NULL, "closedAt" TIMESTAMP(3), "closedBy" TEXT,
 "openingCashSatang" INTEGER NOT NULL CHECK ("openingCashSatang" >= 0),
 "expectedCashSatang" INTEGER, "countedCashSatang" INTEGER CHECK ("countedCashSatang" >= 0),
 "cashDifferenceSatang" INTEGER, "note" TEXT NOT NULL DEFAULT '', "summary" JSONB, "version" INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "Pos2Shift_activeSlot_key" ON "Pos2Shift"("activeSlot");
CREATE INDEX "Pos2Shift_openedAt_idx" ON "Pos2Shift"("openedAt");
ALTER TABLE "Pos2Bill" ADD COLUMN "shiftId" TEXT REFERENCES "Pos2Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Pos2BillChange" ADD COLUMN "shiftId" TEXT REFERENCES "Pos2Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Pos2Bill_paidAt_idx" ON "Pos2Bill"("paidAt");
CREATE INDEX "Pos2Bill_shiftId_idx" ON "Pos2Bill"("shiftId");
