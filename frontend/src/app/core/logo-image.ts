/** تجهيز لوجو الشركة قبل الرفع: PNG مربع 256×256 شفاف (الصورة بتتصغّر وتتوسّط من غير ما تتشوّه). SVG مرفوض عمدًا */
export const LOGO_SIZE = 256;
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const LOGO_MAX_SOURCE_BYTES = 5_000_000;

export function checkLogoFile(f: { type: string; size: number }): string | null {
  if (!LOGO_TYPES.includes(f.type)) return 'الصورة لازم تكون PNG أو JPG أو WebP (مش SVG)';
  if (f.size > LOGO_MAX_SOURCE_BYTES) return 'الصورة كبيرة — الحد الأقصى 5 ميجابايت';
  return null;
}

/** قياس رسم الصورة جوه المربع (contain) */
export function fitInSquare(w: number, h: number, size = LOGO_SIZE): { x: number; y: number; w: number; h: number } {
  const k = Math.min(size / w, size / h);
  const rw = Math.max(1, Math.round(w * k)), rh = Math.max(1, Math.round(h * k));
  return { x: Math.round((size - rw) / 2), y: Math.round((size - rh) / 2), w: rw, h: rh };
}

/** يرجّع PNG بترميز base64 (من غير الـ data: prefix) */
export async function logoToPngBase64(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  try {
    const c = document.createElement('canvas'); c.width = c.height = LOGO_SIZE;
    const ctx = c.getContext('2d'); if (!ctx) throw new Error('canvas');
    const r = fitInSquare(bmp.width, bmp.height);
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, r.x, r.y, r.w, r.h);
    return c.toDataURL('image/png').split(',')[1] ?? '';
  } finally { bmp.close(); }
}
