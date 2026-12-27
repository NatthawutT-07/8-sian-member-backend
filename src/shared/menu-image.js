import express from 'express';

export const imageBody = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: '2mb',
});

export function imageMime(
  bytes,
  makeError = (message) => Object.assign(new Error(message), { status: 400 }),
) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 2 * 1024 * 1024)
    throw makeError('กรุณาเลือกรูป JPG, PNG หรือ WebP ขนาดไม่เกิน 2 MB');
  if (
    bytes.length > 12 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  )
    return 'image/jpeg';
  if (
    bytes.length > 32 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.subarray(-8, -4).toString() === 'IEND'
  )
    return 'image/png';
  if (
    bytes.length > 20 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP' &&
    bytes.readUInt32LE(4) + 8 === bytes.length
  )
    return 'image/webp';
  throw makeError('ไฟล์ไม่ใช่รูป JPG, PNG หรือ WebP ที่รองรับ');
}
