# POS3

ใช้กับหน้าบ้าน `pos-v3/` เท่านั้น Mount ผ่าน `app.js` ที่ `/api/pos3`

ปัจจุบันมีเฉพาะ `GET /status` ตอบ `{ "pos": "pos3", "status": "scaffold" }` ยังไม่เชื่อมฐานข้อมูลหรือใช้ session ของ POS1

เพิ่ม business logic, validation และ routes ของ POS3 ภายในโฟลเดอร์นี้ ห้าม import จาก `pos1` หรือ `pos2` ก่อนเพิ่มระบบขายต้องกำหนดตาราง, session/cookie และสิทธิ์แยกตามรุ่น
