# POS2

## Kitchen cancellations

Deploy migration `202612260004_pos2_kitchen_cancellations` and regenerate Prisma Client before using this feature. `GET /kitchen/reasons` returns enabled admin-managed shortcuts. `POST /kitchen/:id/cancel` accepts an idempotency `key`, current bill `version`, required `reason`, and scope `BILL`, `TICKET`, or `ITEMS` (unique zero-based line `indexes`). Staff/CHEF sessions may cancel open bills from active kitchen tickets. Paid bills and completed/cancelled source tickets are rejected. All bill, ticket, operation and audit updates commit in one serializable transaction.

Partial cancellation subtracts only billed quantities at historical prices, leaving pending QR charges untouched. Whole-table cancellation also cancels all its tickets, resolves pending correction requests and releases the active table. Full snapshots and reasons remain in `Pos2Cancellation` and the audit log. Admin-only endpoints `/api/admin/pos2/cancellations` and `/api/admin/pos2/cancellation-reasons` provide history (latest 200) and shortcut management. Staff cannot change shortcuts or access admin history.

Mount ผ่าน `app.js` ที่ `/api/pos2` สำหรับ UI ใน `frontend/src/features/pos2` และ entry `pos-v2`

ใช้ตาราง `Pos2CatalogItem`, `Pos2Bill`, `Pos2KitchenTicket`, `Pos2StaffSession`, `Pos2Operation` แยกจาก POS1 ส่วนบัญชีพนักงานอ่านจาก `PosUser` เดิม แต่เก็บ session และ cookie ของ POS2 แยกต่างหาก รองรับ role USER/CHEF ที่ active เท่านั้น ตรวจ active/role ทุก request

## API

- `GET /status` สถานะโมดูล `ready` (ไม่ได้ตรวจฐานข้อมูล)
- `POST /login`, `GET /me`, `POST /logout` เข้าสู่ระบบ PosUser ด้วย cookie POS2 อายุ 8 ชั่วโมง ไม่มี fallback ไป Admin
- `GET /catalog` แคชเชียร์อ่านแพ็กเกจ/เมนู ส่วนแก้ไขผ่าน `GET/POST /api/admin/pos2/catalog`, `PUT /api/admin/pos2/catalog/:id` หลังตรวจ session แอดมินเดิม
- `GET/POST /bills`, `GET /bills/:id` เปิด/อ่านบิล ต้อง login
- `POST /bills/:id/items` เพิ่มคนหรือเมนูรอง ต้อง login
- `POST /bills/:id/pay` รับเงินสด/โอน ปิดบิล ต้อง login
- `GET /kitchen`, `PATCH /kitchen/:id` รับและอัปเดตคิวครัว ต้อง login
- `POST /hardware/prints`, `PATCH /hardware/prints/:id` บันทึกคำขอและผลพิมพ์ Android ใช้ `Pos2PrintJob` แยกจากรุ่นแรก ต้อง login
- `GET /order/:token`, `POST /order/:token/items` ลูกค้าดูรายการและสั่งเฉพาะเมนูรองด้วย QR ของบิลที่เปิดอยู่

MAIN คือแพ็กเกจหลัก คิดราคาต่อคน ADDON คือเมนูรองส่งครัว ราคาอาจเป็น 0 หรือมีราคาได้ ใบพิมพ์รวมอาหารที่ลงบิลแล้วทั้งหมดและยอดชำระ ออเดอร์ QR ใหม่เก็บเป็นงานครัวที่มี billingPending ก่อน และลงบิลใน transaction เดียวกับการเปลี่ยนสถานะ DONE

คำสั่งเปิดบิล/เพิ่มรายการ/รับเงินใช้ UUID key เก็บผลใน Pos2Operation ป้องกันส่งซ้ำ และตรวจ version ของบิลใน transaction แบบ Serializable ป้องกันยอดเก่าทับยอดใหม่ เก็บราคาตาม server ตอนสั่ง ไม่รับราคาจาก client

ไฟล์ auth.js ดูแล session, validation.js ตรวจ input, service.js ดูแลราคาและ transaction, routes.js ประกอบ API ห้าม import business logic จาก pos1 หรือ pos3

Migration: `202612230001_pos2_counter` เพิ่มเฉพาะตาราง POS2 และแพ็กเกจตั้งต้น 199/299 ไม่แก้ migration เดิม หลัง deploy รัน `npm run migrate` และ `npm run generate` ตาม workflow backend

แอป Huawei/Android ต้องมี migration `202612230002_pos2_android_print` เพิ่มตารางงานพิมพ์ก่อนใช้งานด้วย ใช้ native HTTPS ไป `/api/pos2/*` พร้อม `POS_ORIGIN` เดิม โดยไม่เปิดรับ Origin แบบ `null` หรือ asset WebView

Migration `202612230003_pos2_pos_user_sessions` เปลี่ยน FK ของ session V2 จาก Admin เป็น PosUser และยกเลิกเฉพาะ session V2 เดิม ไม่แตะข้อมูลขาย บัญชีพนักงาน หรือ session POS1

USER ใช้เคาน์เตอร์/คิวครัวได้ ส่วน CHEF ใช้เฉพาะคิวครัวและทดสอบเครื่องพิมพ์ ไม่มีสิทธิ์อ่านบิล รับเงิน หรือแก้ราคา การระงับบัญชี/เปลี่ยน role/รีเซ็ตรหัสผ่านผ่านหลังบ้านจะยกเลิก session ทั้งสองรุ่น

ตรวจด้วย `npm test` และ `npm run test:pos2` ตัวหลังสร้าง/ลบเฉพาะ schema ทดสอบแบบสุ่ม ไม่แก้ schema ร้าน ครอบคลุม PosUser login, แยก session, ปฏิเสธบัญชี Admin ใน POS, แยกสิทธิ์ครัว/แคชเชียร์/แอดมิน และการเพิกถอน session หลังรีเซ็ตรหัสผ่าน

Migration `202612240001_pos2_mixed_payment` เพิ่มยอดโอน รองรับ CASH / TRANSFER / MIXED โดย receivedSatang รวมเงินสดที่รับและยอดโอน เงินทอน = ยอดรับรวม - ยอดบิล

GET /order/:token/events เป็น SSE ของโต๊ะ ส่ง changed หลัง commit เท่านั้น heartbeat ไม่ query ฐานข้อมูล ใช้ backend process เดียว หากหลาย instance ต้องใช้ shared broker; proxy ต้องปิด buffering งานครัวเก่าที่ไม่มี billingPending ลงบิลไปแล้วจึงไม่บวกซ้ำ

Kitchen queue numbers: migration `202612240002_pos2_kitchen_queue` assigns historical tickets by createdAt/id and uses a unique PostgreSQL sequence for new tickets. Numbers do not reset daily and stay unchanged on retries and status transitions. Kitchen API returns oldest queue number first.

Add-on categories: `202612250001_pos2_addon_categories` adds Pos2Category with FREE/PAID billing modes and optional parent main package (required for FREE). Admin-only /api/admin/pos2/categories supports GET/POST and PUT /:id. FREE prices must be 0 and PAID prices positive. Changing billing mode requires a new category. Ordering validates current category activity and the table's package inside the bill transaction. Price/category-name snapshots are immutable; free add-ons are retained as orders but omitted from payable receipt lines.
