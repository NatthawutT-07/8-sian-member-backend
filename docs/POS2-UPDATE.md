# อัปเดต POS V2 0.1.15 บน backend เดิม

รุ่นล่าสุดเพิ่มแดชบอร์ด POS2 และเปิด–ปิดกะ ต้องรัน migration `202612280001_pos2_shifts` และสร้าง Prisma client ใหม่ก่อน restart จากนั้น deploy frontend คู่กัน เคาน์เตอร์ต้องเปิดกะก่อนเปิดบิลหรือรับชำระ การปิดกะตรวจบิลค้างและบันทึกเงินนับจริง/ขาด–เกิน บิลเก่าไม่ถูกย้ายเข้ากะใหม่ย้อนหลัง

หน้าลูกค้ามี Nav ด้านล่าง รายการอาหารแบบแถว ยืนยันผ่าน popup และลิมิตเมนูละ 10 ชิ้นต่อรอบ หน้าครัวมีรายการแบบกระชับ ปุ่มยกเลิกขนาดเล็ก และเครื่องหมายเช็กอาหารเฉพาะเครื่องซึ่งไม่แก้สถานะออเดอร์ รายละเอียดการจำกัดรีเฟรช/ส่งออเดอร์อยู่ใน [การป้องกันสแปม POS2](POS2-ANTI-SPAM.md)

การ push repository ไม่ได้อัปเดต backend บน Droplet หรือรัน migration ให้อัตโนมัติ ให้ทำขั้นตอนด้านล่าง โดยเก็บ `.env` และฐานข้อมูลเดิมไว้

อัปเดตการตรวจความพร้อม: `/api/pos2/health` ตรวจตารางและคอลัมน์สำหรับกะ/บิล/การยกเลิกจริง โดยไม่อ่านข้อมูลบิล หาก schema ยังไม่ครบจะตอบ HTTP 503 และ `POS2_SCHEMA_NOT_READY` หากเชื่อมต่อฐานข้อมูลไม่ได้จะตอบ `POS2_DATABASE_UNAVAILABLE` เส้นทางพนักงานและแอดมิน POS2 แสดงข้อความให้แจ้งผู้ดูแลแทนข้อผิดพลาด 500 แบบทั่วไป ไม่มี migration ใหม่สำหรับการปรับปรุงนี้ แต่ต้องรัน migration เดิมที่ยังขาดให้ครบ

รุ่น 0.1.11 เพิ่มปุ่มตัวเลขรับชำระในแถบบิล และการยกเลิกจากครัวพร้อมเหตุผล/ประวัติหลังบ้าน ต้องรัน migration `202612260004_pos2_kitchen_cancellations` และ deploy frontend คู่กัน แอป Android ต้องติดตั้ง 0.1.11 เพื่อเรียก API ยกเลิกใหม่ได้

รุ่นนี้เพิ่มคำขอแก้ไขจำนวนคนโดย Admin เท่านั้น รองรับบิลเปิดและบิลชำระแล้ว ต้องรัน migrations `202612260002_pos2_bill_changes` และ `202612260003_pos2_original_payment_total` แล้ว deploy frontend คู่กัน บัญชี POS ส่งคำขอได้ แต่ไม่มีสิทธิ์ยืนยันแก้ไขบิล

บิลที่ชำระแล้วคงยอดรับเงินครั้งแรกใน `paidTotalSatang` และ payment fields เดิม ส่วนเงินคืน/รับเพิ่มเก็บเป็นรายการ signed `differenceSatang` พร้อมช่องทางใน `Pos2BillChange` การสรุปเงินสด/เงินโอนของ POS2 ต้องรวมส่วนต่างตามวันที่ดำเนินการด้วย ไม่ใช้ยอดรับครั้งแรกเป็นยอดสุทธิหลังแก้ไข

POS2 ใช้ server และ DATABASE_URL เดิม บัญชีพนักงานอ่านจาก PosUser เดิม ส่วนบิล เมนู คิวครัว และ session แยกในตาราง Pos2* ไม่ต้องสร้าง database หรือบัญชีพนักงานซ้ำ

โค้ด POS1 ย้ายจาก src/pos เป็น src/pos1 แต่ URL /api/pos และ /api/admin/pos ยังเหมือนเดิม

## อัปเดตบน Droplet / PM2

ใช้ผู้ใช้ deploy และ Node.js 22 ตาม [คู่มือ Droplet](DEPLOY-DROPLET.md) การ push GitHub ไม่ได้ pull โค้ดหรือรัน migration บน Droplet ให้เอง

1. เข้า server แล้วตรวจโค้ดและ process เดิม:

```bash
ssh deploy@168.144.134.249
cd /home/deploy/8-sian-member-backend
git status --short
git rev-parse --short HEAD
pm2 status
```

ถ้ามีไฟล์แก้ค้างบน server ให้เก็บการแก้ไขก่อน pull คง .env เดิมไว้ ตรวจชื่อ database จาก DATABASE_URL ของ server ก่อนสำรอง ตัวอย่างในคู่มือเดิมใช้ sian_member; เครื่องพัฒนาใช้ member ซึ่งเป็นคนละฐานข้อมูลกัน

2. สำรองฐานข้อมูลเดิมก่อน migration ตัวอย่างเมื่อชื่อฐานข้อมูลจริงคือ sian_member:

```bash
mkdir -p ~/backups
chmod 700 ~/backups
umask 077
pos2_backup="$HOME/backups/sian_member-pos2-$(date -u +%Y%m%dT%H%M%SZ).dump"
sudo -u postgres pg_dump -Fc sian_member > "$pos2_backup"
test -s "$pos2_backup"
pg_restore --list "$pos2_backup"
```

ตรวจว่า backup สำเร็จก่อนขั้นถัดไป เปลี่ยนชื่อ sian_member ให้ตรงฐานข้อมูลจริงหาก server ตั้งไว้ต่างกัน

3. ดึงโค้ดและอัปเดตในช่วงหยุดใช้งานสั้น ๆ:

```bash
git pull --ff-only origin main
pm2 stop 8sian-backend
npm ci && npm run generate && npm run migrate
```

ตรวจว่าทั้งสามคำสั่ง npm ผ่านก่อน restart; หากไม่ผ่านให้แก้ error ก่อน ห้ามใช้ prisma migrate reset, db push --force-reset หรือลบฐานข้อมูลเดิม

4. ตรวจ .env ของ server โดยเก็บ DATABASE_URL และค่าเดิมที่ใช้งานไว้อย่างครบถ้วน:

```dotenv
NODE_ENV=production
PORT=3001
FRONTEND_ORIGIN=https://8sianracha.com
POS_ORIGIN=https://api.8sianracha.com
POS2_ORIGIN=https://8sianracha.com
```

FRONTEND_ORIGIN/POS2_ORIGIN ต้องตรงโดเมนเว็บไซต์จริง ไม่มี path หรือ slash ท้าย ส่วน POS_ORIGIN ให้คงค่าที่แอป POS เดิมส่งอยู่ APK V2 รุ่นนี้ส่ง https://api.8sianracha.com อย่าสร้าง .env ทับไฟล์เดิมจากตัวอย่างทั้งไฟล์

5. เปิดแอปและตรวจสถานะ:

```bash
pm2 restart 8sian-backend --update-env
pm2 save
pm2 status
curl --fail-with-body http://127.0.0.1:3001/api/health
curl --fail-with-body https://api.8sianracha.com/api/health
curl --fail-with-body https://api.8sianracha.com/api/pos2/status
curl --fail-with-body http://127.0.0.1:3001/api/pos2/health
curl --fail-with-body https://api.8sianracha.com/api/pos2/health
pm2 logs 8sian-backend --lines 50 --nostream
```

`/api/health` ควรได้ {"status":"ok"} และ `/api/pos2/health` ต้องได้ HTTP 200 พร้อม {"pos":"pos2","status":"ready"} ส่วน `/api/pos2/status` อย่างเดียวไม่ได้ตรวจฐานข้อมูล หาก readiness ตอบ 503 ให้ตรวจ logs และผล `npm run migrate`/`npm run generate` ก่อนเปิดใช้งาน จากนั้นทดสอบ login และขั้นตอนหน้าร้านตามรายการด้านล่าง

## Migration ที่เพิ่ม

npm run migrate ใช้ prisma migrate deploy และรันเฉพาะ migration ที่ server ยังไม่มี:

| Migration | ผล |
| --- | --- |
| 202612230001_pos2_counter | ตาราง POS2 และแพ็กเกจตั้งต้น |
| 202612230002_pos2_android_print | งานพิมพ์ Android |
| 202612230003_pos2_pos_user_sessions | session POS2 ผูก PosUser; ยกเลิกเฉพาะ session V2 แบบเก่า |
| 202612240001_pos2_mixed_payment | ยอดโอนสำหรับเงินสดและเงินโอน |
| 202612240002_pos2_kitchen_queue | เลขคิวถาวรและเติมเลขให้คิวเก่า |
| 202612250001_pos2_addon_categories | หมวด Add-on ฟรี/เสียเงินและแพ็กเกจที่สั่งได้ |
| 202612250002_pos2_print_documents | แยกประเภทงานพิมพ์ ENTRY/RECEIPT และคงงานพิมพ์เดิม |
| 202612260001_pos2_menu_images | Add menu photo storage and versioned image URLs |
| 202612260002_pos2_bill_changes | คำขอแก้ไขบิลและประวัติการแก้ไขโดย Admin |
| 202612260003_pos2_original_payment_total | เก็บยอดรับชำระครั้งแรกของบิล |
| 202612260004_pos2_kitchen_cancellations | ยกเลิกบิล/คิว/รายการจากครัว พร้อมเหตุผลลัดและประวัติ |
| 202612280001_pos2_shifts | กะ POS2 ผูกยอดรับชำระ/ปรับปรุงเงินสดและเงินโอน พร้อมสรุปปิดกะ |

migration เหล่านี้รักษาบิลและยอดเงินเดิม เลขคิวเรียงต่อเนื่อง ไม่เริ่มใหม่รายวัน และอาจมีเลขเว้นจาก transaction ที่ไม่สำเร็จได้

## Nginx และสถานะอาหารทันที

หน้าลูกค้าใช้ SSE เชื่อมต่อค้างไว้ เมื่อมีการเปลี่ยนสถานะจะโหลดเฉพาะโต๊ะนั้น heartbeat ไม่ query ฐานข้อมูล

รุ่นนี้ใช้ backend process เดียว / PM2 fork 1 instance การขยายหลาย instance ต้องเพิ่ม shared event broker ก่อน ไม่ใช้ PM2 cluster หลาย worker กับ SSE ของรุ่นนี้

ในไฟล์ Nginx เดิมของ API ให้เพิ่ม location ต่อไปนี้ภายใน server ที่ให้บริการ HTTPS โดยเก็บ SSL, location และค่าที่มีอยู่ไว้:

```nginx
location ~ "^/api/pos2/order/[a-f0-9]{64}/events$" {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 75s;
}
```

ตัวอย่างนี้อิง Nginx เป็น proxy ชั้นเดียวตามคู่มือเดิม วาง regex นี้ก่อน regex ทั่วไปที่อาจครอบเส้นทาง /api หากมี ตรวจและ reload เฉพาะเมื่อ config ผ่าน:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

## อัปเดต frontend และ APK

Deploy repository 8-sian-member-frontend จาก main หลัง backend พร้อม โดยตั้ง build variables:

```dotenv
VITE_API_URL=https://api.8sianracha.com
VITE_POS2_PUBLIC_URL=https://8sianracha.com
```

Build: npm ci && npm run build, output: dist, คง SPA fallback สำหรับ /pos-v2/* ให้เปิด index.html ได้ หาก Cloudflare Pages ผูก main ไว้ การ push จะเริ่ม deploy ตามการตั้งค่าบนบริการนั้น

ติดตั้ง APK POS V2 0.1.15 ทับรุ่น V2 เดิมด้วย signing key เดิม บัญชี PosUser role USER ใช้เคาน์เตอร์; CHEF ใช้ครัว; จัดการราคาและแดชบอร์ดใช้ Admin บนเว็บ /pos-v2/manage

## ทดสอบหลังอัปเดต

1. เข้า /pos-v2/manage ด้วย Admin ตรวจแพ็กเกจและราคา
2. เข้า /pos-v2/counter ด้วย PosUser USER เปิดกะ แล้วเปิดโต๊ะทดสอบและตรวจพิมพ์ QR อัตโนมัติ
3. สแกนจากโทรศัพท์ ส่งเมนูเพิ่ม: แสดงรออาหารและยังไม่รวมในยอดบิล
4. เข้า /pos-v2/kitchen ด้วย CHEF: ตรวจเลขคิว เลือกคิว กดรับงาน แล้วทำเสร็จ
5. หน้าลูกค้าอัปเดตอาหารและยอดโดยไม่ refresh เอง
6. เคาน์เตอร์แตะโต๊ะเดิม: โหลดบิลล่าสุดและยอดที่รวมอาหารทำเสร็จแล้ว ปุ่มรับชำระตรวจข้อมูลอีกครั้ง
7. ทดสอบเงินสด เงินโอน และจ่ายผสม เงินทอนต้องถูกต้อง
8. ปิดบิลแล้ว QR เก่าใช้สั่งต่อไม่ได้ เปิดโต๊ะหมายเลขเดิมรอบใหม่ต้องได้ QR ใหม่
9. ตรวจแดชบอร์ดช่วงวันที่ปัจจุบัน ปิดบิลค้างให้หมด ปิดกะด้วยยอดนับจริง แล้วตรวจรายงานกะ
10. ทดสอบ POS1 เดิมและสมาชิกยัง login ได้

## อัปเดตบน PC สำหรับพัฒนา

จาก root workspace ให้หยุด backend ก่อนสร้าง Prisma client บน Windows เพื่อไม่ให้ DLL ถูกล็อก:

```powershell
npm.cmd install
npm.cmd run generate -w backend
npm.cmd run migrate -w backend
npm.cmd run dev:backend
# อีก terminal
npm.cmd run dev:frontend
```

เปิด http://localhost:5173/pos-v2/counter และ /pos-v2/kitchen หากใช้ entry แยกให้ npm.cmd run dev:pos-v2 ที่ port 5174 การ migrate บน PC ไม่ได้อัปเดตฐานข้อมูล Droplet

## การตรวจในโครงการ

npm test และ npm run test:pos2 จาก backend; test:pos2 สร้างและลบ schema ทดสอบของตัวเอง ไม่ reset ฐานข้อมูลร้าน แต่ต้องมีสิทธิ์ CREATE SCHEMA จึงควรรันใน development/test environment

## รูปเมนู POS2

ต้องรัน migration `202612260001_pos2_menu_images` และ generate Prisma client รูปเก็บใน PostgreSQL เดิม ไม่ต้องสร้าง uploads directory หรือบริการเก็บไฟล์เพิ่ม การสำรองฐานข้อมูลเดิมจะรวมรูปด้วย

```bash
npm ci && npm run generate && npm run migrate &&
pm2 restart 8sian-backend --update-env
```

ถ้าใช้ไฟล์ตามคู่มือ Droplet และมีบล็อกอัปโหลดรูป ordering-menu เดิม ให้รันจากโฟลเดอร์ backend บนเครื่อง API เพื่อสำรองไฟล์ แก้ location ตรวจ `nginx -t` และ reload เมื่อผ่าน

```bash
sudo node scripts/enable-pos2-images.mjs /etc/nginx/sites-available/8sian-backend
```

กรณีแก้ด้วยมือ ใน server HTTPS ของ API ให้เปลี่ยนบรรทัด `location` ของรูป ordering-menu เดิมให้ตรงกับตัวอย่างนี้ ถ้ายังไม่มีให้เพิ่มทั้งบล็อก เก็บ SSL และขีดจำกัด 16 KB ของเส้นทางทั่วไปไว้ หากมี location แยกสำหรับรูป POS2 ที่รองรับ 2 MB อยู่แล้ว ให้ใช้ของเดิมได้

```nginx
location ~ ^/api/admin/(ordering-menu|pos2/catalog)/[a-f0-9-]+/image$ {
    client_max_body_size 2m;
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Deploy frontend ที่มีช่องอัปโหลดด้วย API รูปเป็น public /api/pos2/menu-images/:id/:version รองรับ API/web คนละโดเมนตาม CORS เดิม มีแคชจำกัดหน่วยความจำและ URL เวอร์ชันใหม่ทุกครั้งที่เปลี่ยนรูป ส่วนการอัปโหลด/ลบผ่าน Admin session เท่านั้น เมนูและบิลอ่านเฉพาะ metadata ไม่ดึง binary รูปทั้งก้อน และไม่เอารูปอาหารไปพิมพ์ใบเสร็จ
