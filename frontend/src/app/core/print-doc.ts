/**
 * طباعة مستند منفصل (نموذج إجازة وغيره) من غير ما نلمس الصفحة الحالية: iframe مخفي بمحتوى مهرّب بالكامل (مفيش HTML خام من بيانات).
 * «حفظ PDF» من نافذة طباعة المتصفح (مفيش مكتبة PDF في الواجهة).
 */
const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export interface PrintDoc { title: string; subtitle?: string; fields: [string, unknown][]; signatures?: string[] }

export function printDocHtml(d: PrintDoc): string {
  const rows = d.fields.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v) || '—'}</td></tr>`).join('');
  const sig = (d.signatures ?? []).map((s) => `<div class="sig"><div class="line"></div>${esc(s)}</div>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(d.title)}</title><style>
    body{font-family:Tahoma,Arial,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}p.sub{margin:0 0 16px;color:#555}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:8px 10px;text-align:right;font-size:14px}th{width:32%;background:#f2f2f2}
    .sigs{display:flex;gap:24px;margin-top:48px}.sig{flex:1;text-align:center;font-size:13px}.line{border-top:1px solid #000;margin-bottom:6px;height:28px}
  </style></head><body><h1>${esc(d.title)}</h1>${d.subtitle ? `<p class="sub">${esc(d.subtitle)}</p>` : ''}<table>${rows}</table><div class="sigs">${sig}</div></body></html>`;
}

export function printDoc(d: PrintDoc): void {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  f.srcdoc = printDocHtml(d);
  f.onload = () => { try { f.contentWindow?.focus(); f.contentWindow?.print(); } finally { setTimeout(() => f.remove(), 2000); } };
  document.body.appendChild(f);
}
