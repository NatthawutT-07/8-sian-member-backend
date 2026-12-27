ALTER TABLE "Pos2Bill" DROP CONSTRAINT "Pos2Bill_status_check";
ALTER TABLE "Pos2Bill" ADD CONSTRAINT "Pos2Bill_status_check" CHECK ("status" IN ('OPEN', 'PAID', 'CANCELLED'));
ALTER TABLE "Pos2KitchenTicket" DROP CONSTRAINT "Pos2KitchenTicket_status_check";
ALTER TABLE "Pos2KitchenTicket" ADD CONSTRAINT "Pos2KitchenTicket_status_check" CHECK ("status" IN ('NEW', 'PREPARING', 'DONE', 'CANCELLED'));

CREATE TABLE "Pos2CancellationReason" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL UNIQUE,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "Pos2CancellationReason" ("id", "name") VALUES ('58e23981-93ab-43a0-a129-a80539fb2a44', 'ของหมด');

CREATE TABLE "Pos2Cancellation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "billId" TEXT NOT NULL REFERENCES "Pos2Bill"("id") ON DELETE RESTRICT,
  "ticketId" TEXT NOT NULL REFERENCES "Pos2KitchenTicket"("id") ON DELETE RESTRICT,
  "scope" TEXT NOT NULL CHECK ("scope" IN ('BILL', 'TICKET', 'ITEMS')),
  "reason" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "tableLabel" TEXT NOT NULL,
  "items" JSONB NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "Pos2Cancellation_billId_createdAt_idx" ON "Pos2Cancellation"("billId", "createdAt");
CREATE INDEX "Pos2Cancellation_createdAt_idx" ON "Pos2Cancellation"("createdAt");
