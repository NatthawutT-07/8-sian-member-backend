# POS1 — รุ่นเดิม

ย้ายจาก `src/pos` โดยคง API `/api/pos` และ `/api/admin/pos` เดิมทั้งหมด ใช้กับหน้าบ้าน `pos/` และระบบ ordering/admin เดิม

โฟลเดอร์ `pos2` และ `pos3` สำหรับหน้าบ้านรุ่นใหม่ ห้าม import business logic ข้ามรุ่น ส่วน infrastructure กลางอยู่ที่ `config`, `middleware`, `shared` และ `db`
