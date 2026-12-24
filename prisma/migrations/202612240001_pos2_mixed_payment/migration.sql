ALTER TABLE "Pos2Bill" ADD COLUMN "transferSatang" INTEGER NOT NULL DEFAULT 0
  CHECK ("transferSatang" >= 0 AND "transferSatang" <= "totalSatang");
-- Preserve the existing tender history: old transfer bills were paid entirely by transfer.
UPDATE "Pos2Bill" SET "transferSatang" = "totalSatang" WHERE "paymentMethod" = 'TRANSFER';
