-- The first payment remains immutable when Admin corrects a paid bill.
ALTER TABLE "Pos2Bill" ADD COLUMN "paidTotalSatang" INTEGER CHECK ("paidTotalSatang" >= 0);
UPDATE "Pos2Bill" SET "paidTotalSatang" = "totalSatang" WHERE "status" = 'PAID';
ALTER TABLE "Pos2Bill" DROP CONSTRAINT "Pos2Bill_check";
ALTER TABLE "Pos2Bill" ADD CONSTRAINT "Pos2Bill_transfer_payment_check"
  CHECK ("transferSatang" >= 0 AND "transferSatang" <= COALESCE("paidTotalSatang", "totalSatang"));
