import { BadRequestException } from '@nestjs/common';

/** لوجو الشركة: PNG مربع 256×256 بس (الواجهة بتصغّر وبتحوّل أي صورة لكده قبل الرفع). SVG مرفوض عمدًا (ممكن يشيل كود) */
export const LOGO_SIZE = 256;
export const LOGO_MAX_BYTES = 200_000;

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IEND = Buffer.from('0000000049454e44ae426082', 'hex');
const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'BAD_LOGO', message });

export function parseLogoPng(b64: unknown): Buffer {
  if (typeof b64 !== 'string' || !b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw bad('اللوجو لازم يتبعت كـ PNG (base64)');
  if (b64.length > Math.ceil((LOGO_MAX_BYTES * 4) / 3) + 4) throw bad('حجم اللوجو كبير — الحد الأقصى 200 كيلوبايت');
  const png = Buffer.from(b64, 'base64');
  if (png.length > LOGO_MAX_BYTES) throw bad('حجم اللوجو كبير — الحد الأقصى 200 كيلوبايت');
  if (png.length < 45 || !png.subarray(0, 8).equals(SIGNATURE) || png.readUInt32BE(8) !== 13 || png.toString('ascii', 12, 16) !== 'IHDR') throw bad('الملف مش PNG سليم');
  if (png.readUInt32BE(16) !== LOGO_SIZE || png.readUInt32BE(20) !== LOGO_SIZE) throw bad(`اللوجو لازم يبقى ${LOGO_SIZE}×${LOGO_SIZE} بكسل`);
  if (!png.subarray(png.length - 12).equals(IEND)) throw bad('ملف الـ PNG ناقص');
  return png;
}

/** ملف أيقونة ويندوز (ICO) بصورة PNG واحدة جواه (ويندوز بيقبل PNG مضغوط للأيقونة 256) */
export function pngToIco(png: Buffer): Buffer {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); // نوع: أيقونة، عدد الصور: 1
  head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); // 256×256 بتتكتب 0 في العرض والارتفاع
  head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}
