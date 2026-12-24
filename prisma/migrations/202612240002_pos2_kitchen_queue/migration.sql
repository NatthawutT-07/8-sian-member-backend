-- Keep existing tickets and assign their numbers in historical creation order.
CREATE SEQUENCE "Pos2KitchenTicket_queueNumber_seq";
ALTER TABLE "Pos2KitchenTicket" ADD COLUMN "queueNumber" INTEGER;
WITH numbered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt", "id")::INTEGER AS number
  FROM "Pos2KitchenTicket"
)
UPDATE "Pos2KitchenTicket" AS ticket
SET "queueNumber" = numbered.number FROM numbered WHERE ticket."id" = numbered."id";
SELECT setval('"Pos2KitchenTicket_queueNumber_seq"', COALESCE(MAX("queueNumber"), 1), COUNT(*) > 0)
FROM "Pos2KitchenTicket";
ALTER TABLE "Pos2KitchenTicket" ALTER COLUMN "queueNumber" SET NOT NULL;
ALTER TABLE "Pos2KitchenTicket" ALTER COLUMN "queueNumber" SET DEFAULT nextval('"Pos2KitchenTicket_queueNumber_seq"');
ALTER SEQUENCE "Pos2KitchenTicket_queueNumber_seq" OWNED BY "Pos2KitchenTicket"."queueNumber";
CREATE UNIQUE INDEX "Pos2KitchenTicket_queueNumber_key" ON "Pos2KitchenTicket"("queueNumber");
