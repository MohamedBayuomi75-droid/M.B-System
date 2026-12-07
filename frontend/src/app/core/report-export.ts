/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * تصدير التقارير الإدارية (11.3/11.4، DEC-0150 د-10) لـ Excel بـ SheetJS اللي مع البرنامج (/legacy/vendor/xlsx.full.min.js).
 * سطر عنوان (التقرير والفلتر ووقت الحساب)، والعناوين، والصفوف (الأرقام كأرقام مش نص)، وسطر إجمالي اختياري. الشيت من اليمين للشمال.
 */
function loadXlsx(): Promise<any> {
  const w = window as any;
  if (w.XLSX) return Promise.resolve(w.XLSX);
  return new Promise((resolve, reject) => {
    const sc = document.createElement('script'); sc.src = '/legacy/vendor/xlsx.full.min.js';
    sc.onload = () => resolve(w.XLSX); sc.onerror = () => reject(new Error('تعذّر تحميل مكتبة Excel'));
    document.head.appendChild(sc);
  });
}
/** قيمة رقمية للخلية: فاضي لو مفيش، ورقم لو فيه */
export const xn = (v: unknown) => (v === null || v === undefined || v === '' ? '' : Number(v));

export async function exportReport(o: { title: string; sheet: string; file: string; head: string[]; rows: unknown[][]; total?: unknown[]; wide?: number[] }) {
  const X = await loadXlsx();
  const ws = X.utils.aoa_to_sheet([[o.title], [], o.head, ...o.rows, ...(o.total ? [o.total] : [])]);
  ws['!cols'] = o.head.map((h, i) => ({ wch: (o.wide ?? [1]).includes(i) ? 28 : Math.max(10, h.length + 2) }));
  const wb = X.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
  X.utils.book_append_sheet(wb, ws, o.sheet);
  X.writeFile(wb, o.file);
}
