import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, realpathSync, writeFileSync, constants } from 'node:fs';

// Extend only the existing menu upload location, preserving proxy and TLS settings.
const site = realpathSync(process.argv[2] || '/etc/nginx/sites-available/8sian-backend');
const config = readFileSync(site, 'utf8');
const legacy = 'location ~ ^/api/admin/ordering-menu/[a-f0-9-]+/image$';
const combined = 'location ~ ^/api/admin/(ordering-menu|pos2/catalog)/[a-f0-9-]+/image$';
const locations = config.split(/\r?\n/).map((line) => line.trim()).filter((line) =>
  line.startsWith('location ') && line.includes('pos2/catalog'),
);
if (locations.length) {
  console.log('พบ location สำหรับ POS2 แล้ว กรุณาตรวจ client_max_body_size 2m ในบล็อกนี้', locations);
} else {
  const lines = config.split(/\r?\n/).filter((line) => line.trim() === legacy + ' {');
  const block = config.slice(config.indexOf(legacy)).split('}')[0];
  if (lines.length !== 1 || config.split(legacy).length !== 2 ||
      !/^\s*client_max_body_size\s+2m;/m.test(block)) {
    throw new Error('ตรวจสอบ location อัปโหลดรูปตาม docs/POS2-UPDATE.md ในไฟล์ ' + site);
  }
  const test = () => execFileSync('nginx', ['-t'], { stdio: 'inherit' });
  test();
  const backup = site + '.backup-' + Date.now();
  copyFileSync(site, backup, constants.COPYFILE_EXCL);
  console.log('สำรองไฟล์แล้ว', backup);
  try {
    writeFileSync(site, config.replace(legacy, combined));
    test();
    execFileSync('systemctl', ['reload', 'nginx'], { stdio: 'inherit' });
  } catch (error) {
    copyFileSync(backup, site);
    throw error;
  }
  console.log('เปิดอัปโหลดรูป POS2 แล้ว');
}
