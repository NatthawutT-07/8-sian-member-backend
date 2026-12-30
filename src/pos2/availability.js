// Keep database details in server logs, never in staff/customer responses.
export function pos2AvailabilityError(error) {
  if (['P2021', 'P2022'].includes(error.code)) {
    return {
      code: 'POS2_SCHEMA_NOT_READY',
      message: 'ระบบ POS V2 ยังไม่พร้อมใช้งาน กรุณาแจ้งผู้ดูแลให้อัปเดตระบบฐานข้อมูล',
    };
  }
  if (['P1001', 'P1002', 'P1008', 'P1017', 'P2024'].includes(error.code)) {
    return {
      code: 'POS2_DATABASE_UNAVAILABLE',
      message: 'ระบบ POS V2 เชื่อมต่อฐานข้อมูลไม่ได้ชั่วคราว กรุณาลองใหม่อีกครั้ง',
    };
  }
  return null;
}

export async function checkPos2Readiness(db) {
  // LIMIT 0 validates the required tables/columns without reading business data.
  await db.$queryRaw`
    SELECT b."shiftId", c."shiftId", s."activeSlot", r."active", k."billId"
    FROM "Pos2Bill" b, "Pos2BillChange" c, "Pos2Shift" s,
         "Pos2CancellationReason" r, "Pos2Cancellation" k
    LIMIT 0
  `;
}
