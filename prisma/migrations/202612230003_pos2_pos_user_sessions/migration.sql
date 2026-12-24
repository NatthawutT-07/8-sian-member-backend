-- Revoke only old POS2 owner sessions. Bills and POS1 sessions are preserved.
DELETE FROM "Pos2StaffSession";
ALTER TABLE "Pos2StaffSession" DROP CONSTRAINT "Pos2StaffSession_adminId_fkey";
ALTER TABLE "Pos2StaffSession" DROP COLUMN "adminId";
ALTER TABLE "Pos2StaffSession" ADD COLUMN "userId" TEXT NOT NULL;
ALTER TABLE "Pos2StaffSession" ADD CONSTRAINT "Pos2StaffSession_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "PosUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
