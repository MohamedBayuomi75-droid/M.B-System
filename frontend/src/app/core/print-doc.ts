/**
 * طباعة مستند منفصل (نموذج إجازة وغيره) من غير ما نلمس الصفحة الحالية: iframe مخفي بمحتوى مهرّب بالكامل (مفيش HTML خام من بيانات).
 * «حفظ PDF» من نافذة طباعة المتصفح (مفيش مكتبة PDF في الواجهة).
 */
const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** رأس الطباعة: لوجو الشركة + اسمها + «M.B System» صغير. بيظهر بس لما اسم الشركة مسجّل (من غيره الرأس زي ما كان) */
const companyName = (): string => { try { return (localStorage.getItem('mb.company') ?? '').trim(); } catch { return ''; } };
const logoSrc = (): string => { try { return location.origin + '/api/v1/brand/logo'; } catch { return ''; } };

export function brandHeaderHtml(name: string = companyName(), src: string = logoSrc()): string {
  if (!name) return '';
  return `<div class="brand"><img src="${esc(src)}" alt=""><div><b>${esc(name)}</b><span dir="ltr">M.B System</span></div></div>`;
}
const BRAND_CSS = '.brand{display:flex;align-items:center;gap:10px;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #999}.brand img{width:48px;height:48px;object-fit:contain}.brand b{display:block;font-size:17px}.brand span{display:block;font-size:11px;color:#555}';

export interface PrintDoc { title: string; subtitle?: string; fields: [string, unknown][]; signatures?: string[] }

export function printDocHtml(d: PrintDoc): string {
  const rows = d.fields.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v) || '—'}</td></tr>`).join('');
  const sig = (d.signatures ?? []).map((s) => `<div class="sig"><div class="line"></div>${esc(s)}</div>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(d.title)}</title><style>
    body{font-family:Tahoma,Arial,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}p.sub{margin:0 0 16px;color:#555}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:8px 10px;text-align:right;font-size:14px}th{width:32%;background:#f2f2f2}
    .sigs{display:flex;gap:24px;margin-top:48px}.sig{flex:1;text-align:center;font-size:13px}.line{border-top:1px solid #000;margin-bottom:6px;height:28px}${BRAND_CSS}
  </style></head><body>${brandHeaderHtml()}<h1>${esc(d.title)}</h1>${d.subtitle ? `<p class="sub">${esc(d.subtitle)}</p>` : ''}<table>${rows}</table><div class="sigs">${sig}</div></body></html>`;
}

/** تقرير من كذا جدول (كشف حساب) — كل خلية مهرّبة */
export interface ReportSection { title: string; head: string[]; rows: string[][]; foot?: string[] }
export interface ReportDoc { title: string; subtitle?: string; sections: ReportSection[] }

export function reportDocHtml(d: ReportDoc): string {
  const tr = (cells: string[], tag: 'td' | 'th') => `<tr>${cells.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
  const body = d.sections.map((s) => `<h2>${esc(s.title)}</h2><table><thead>${tr(s.head, 'th')}</thead><tbody>${
    s.rows.map((r) => tr(r, 'td')).join('') || `<tr><td colspan="${s.head.length}">لا سجلات</td></tr>`}</tbody>${s.foot ? `<tfoot>${tr(s.foot, 'th')}</tfoot>` : ''}</table>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(d.title)}</title><style>
    @page{size:A4 landscape;margin:10mm}body{font-family:Tahoma,Arial,sans-serif;margin:16px;color:#111}h1{font-size:19px;margin:0 0 4px}h2{font-size:14px;margin:16px 0 6px}p.sub{margin:0;color:#555}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:4px 6px;text-align:right;font-size:11.5px}thead th,tfoot th{background:#f2f2f2}tr{break-inside:avoid}${BRAND_CSS}
  </style></head><body>${brandHeaderHtml()}<h1>${esc(d.title)}</h1>${d.subtitle ? `<p class="sub">${esc(d.subtitle)}</p>` : ''}${body}</body></html>`;
}

export function printReport(d: ReportDoc): void { printHtml(reportDocHtml(d)); }

export function printDoc(d: PrintDoc): void { printHtml(printDocHtml(d)); }

function printHtml(html: string): void {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  f.srcdoc = html;
  f.onload = () => { try { f.contentWindow?.focus(); f.contentWindow?.print(); } finally { setTimeout(() => f.remove(), 2000); } };
  document.body.appendChild(f);
}
