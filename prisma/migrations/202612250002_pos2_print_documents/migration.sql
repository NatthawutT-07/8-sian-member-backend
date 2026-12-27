-- Preserve existing print audit records while distinguishing opening and paid receipts.
ALTER TABLE "Pos2PrintJob" DROP CONSTRAINT "Pos2PrintJob_kind_check";
ALTER TABLE "Pos2PrintJob" ADD CONSTRAINT "Pos2PrintJob_kind_check"
  CHECK ("kind" IN ('BILL', 'ENTRY', 'RECEIPT', 'TEST'));
