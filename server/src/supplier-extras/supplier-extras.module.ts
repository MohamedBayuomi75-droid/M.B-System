import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { hasPagePermission } from '../authz/effective-permissions';
import { sharedRows } from '../common/coalesce';
import type { DocChangeDto } from '../data/data.dto';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import {
  filterInvoices, Inv, invoiceStatusKey, isInvoiceOverdue, paidByInvoice, returnedByInvoice, roundMoney, searchDateText, searchFlatten, searchHas, searchInvoiceText,
  searchNorm, searchSupplierText, searchTokens, Supplier, todayIso,
} from '../supplier-invoices/invoice-rules';

/**
 * بقية الموردين (13م.3، DEC-0156 م-3): إشعارات الخصم، والتقارير الدورية، وأرشيف الموردين، والاقتراحات.
 * كله بيقرا من نفس بيانات الفواتير والدفعات والموردين، ومفيش جداول جديدة. القواعد = الواجهة القديمة (renderer/modules/ledger):
 *  - pages-quarterly.js (quarterlyInvoices + noticeAmountsFor): ق-1 مبلغ الإشعار بعد طرح المرتجعات المربوطة، زي القديمة.
 *  - pages-reports.js (periodicReportInvoices + lgRenderReportsPage): القيمة والضريبة والمخصوم من غير إشارة، والصافي بإشارة المرتجع.
 *  - pages-archive.js (archiveSuppliersView + المجلدات الفرعية). ق-3/ق-4: مفيش سلة مهملات ولا مجلدات يدوية (الاتنين 0 سجل).
 *  - pages-categories.js + app.js: الاقتراحات في نفس المفاتيح (docs) اللي القديمة ونافذة الفاتورة الجديدة بيقروها.
 *    ق-2: الحذف وتغيير الاسم في قايمة الاقتراحات بس؛ الفواتير مابتتلمسش (القديمة كانت بتعدّلها كلها مرة واحدة).
 */
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const s = (v: unknown) => (v == null ? '' : String(v));
/** state.js CATEGORY_SUGGESTIONS */
export const CATEGORY_SUGGESTIONS = ['مصاريف', 'تكاليف', 'أصول ثابتة', 'مخزون / مشتريات'];
/** pages-archive.js SUPPLIER_DOC_TYPES (للعرض بس) */
const DOC_TYPES: Record<string, string> = {
  tax_card: 'بطاقة ضريبية', commercial_reg: 'سجل تجاري', national_id: 'بطاقة شخصية', authorization: 'تفويض', contract: 'عقد',
  registration_cert: 'شهادة تسجيل', bank_letter: 'خطاب بنكي',
};
const PERIODS = ['Q1', 'Q2', 'Q3', 'Q4', 'ALL'] as const;
const quarterOf = (d: unknown) => { const t = s(d).slice(0, 10); const m = Number(t.slice(5, 7)); return /^\d{4}-\d{2}/.test(t) && m >= 1 && m <= 12 ? { year: Number(t.slice(0, 4)), quarter: Math.ceil(m / 3) } : null; };

/** noticeAmountsFor (helpers.js:606): خصم وأساسي الفاتورة بعد طرح المرتجعات المربوطة بيها */
export function noticeAmounts(inv: Inv, all: Inv[]): { withheld: number; baseValue: number } {
  let withheld = Number(inv.withheld || 0);
  let baseValue = Number(inv.baseValue || 0);
  if (inv.isReturn) return { withheld, baseValue };
  const rets = all.filter((i) => i.isReturn && i.linkedInvoiceId === inv.id);
  if (rets.length) {
    withheld = Math.max(0, roundMoney(withheld - rets.reduce((a, b) => a + Number(b.withheld || 0), 0), 2));
    baseValue = Math.max(0, roundMoney(baseValue - rets.reduce((a, b) => a + Number(b.baseValue || 0), 0), 2));
  }
  return { withheld, baseValue };
}

export class InvoiceReportQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{4}$/) year?: string;
  @ApiPropertyOptional({ enum: PERIODS }) @IsOptional() @IsIn(PERIODS as unknown as string[]) period?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) supplierId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{2}$/) month?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) project?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['', 'invoice', 'return']) kind?: '' | 'invoice' | 'return';
  @ApiPropertyOptional() @IsOptional() @IsIn(['', 'paid', 'partial', 'unpaid', 'overdue', 'return']) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['', 'yes', 'no']) withheld?: '' | 'yes' | 'no';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) min?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) max?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['new', 'old', 'amount_desc', 'amount_asc', 'supplier', 'no']) sort?: string;
}
export class ArchiveListQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) q?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{4}$/) year?: string;
  @ApiPropertyOptional({ enum: ['', 'empty', 'papers', 'invoices', 'payments', 'notices'] }) @IsOptional() @IsIn(['', 'empty', 'papers', 'invoices', 'payments', 'notices']) content?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) doc?: string;
  @ApiPropertyOptional({ enum: ['name', 'files', 'recent'] }) @IsOptional() @IsIn(['name', 'files', 'recent']) sort?: string;
}
export class NameDto { @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) name: string }
export class RenameDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) from: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) to: string;
}
export class LinkedItemDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(100) supplierId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) desc?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) supplierCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) internalCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) itemDescription?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^$|^\d+(\.\d+)?$/, { message: 'سعر الوحدة رقم موجب' }) unitPrice?: string;
}

@Injectable()
export class SupplierExtrasService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService) {}

  private need(u: AuthUser, page: string, action: 'view' | 'add' | 'edit' | 'delete') {
    if (!hasPagePermission(u.permissions, page, action)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: action === 'view' ? 'ليس لديك صلاحية على هذه الصفحة' : '🔒 ماعندكش صلاحية على الاقتراحات' });
  }
  private async load() {
    const [invs, sups, pays] = await Promise.all([sharedRows(this.ds, 'ledger.invoices'), sharedRows(this.ds, 'ledger.suppliers'), sharedRows(this.ds, 'ledger.payments')]);
    const all: Inv[] = invs.map((x) => ({ ...x.data, id: x.id }) as Inv);
    const suppliers = new Map<string, Supplier>(sups.map((x) => [x.id, { ...x.data, id: x.id } as Supplier]));
    return { all, suppliers, payments: pays.map((p) => ({ ...p.data, id: p.id }) as J) };
  }
  private row(i: Inv, suppliers: Map<string, Supplier>, paid: Map<string, number>, returned: Map<string, number>) {
    const sup = suppliers.get(i.supplierId);
    return { ...i, supplierName: s(sup?.name), supplierTaxId: s(sup?.taxId), status: invoiceStatusKey(i, paid, returned), overdue: isInvoiceOverdue(i, paid, todayIso(), returned) };
  }
  private yearsOf(all: Inv[], keep: (i: Inv) => boolean) {
    const set = new Set<number>([Number(todayIso().slice(0, 4))]);
    all.forEach((i) => { const q = keep(i) ? quarterOf(i.date) : null; if (q) set.add(q.year); });
    return [...set].sort((a, b) => b - a);
  }
  /** قوايم الفلاتر (pfSupplierCombo / pfDistinctSelect): من كل الفواتير زي القديمة */
  private options(all: Inv[], suppliers: Map<string, Supplier>) {
    const distinct = (k: string) => [...new Set(all.map((i) => s(i[k])).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
    return { suppliers: [...suppliers.values()].map((x) => ({ id: x.id, name: s(x.name) })).sort((a, b) => a.name.localeCompare(b.name, 'ar')), categories: distinct('category'), projects: distinct('project') };
  }
  private inPeriod(i: Inv, year: number, period: string, from?: string, to?: string) {
    const q = quarterOf(i.date);
    if (!q || q.year !== year) return false;
    if (period !== 'ALL' && q.quarter !== Number(period.slice(1))) return false;
    const d = s(i.date);
    if (from && (!d || d < from)) return false;
    if (to && (!d || d > to)) return false;
    return true;
  }

  /** تقرير إشعارات الخصم (pages-quarterly.js) */
  async withholding(u: AuthUser, f: InvoiceReportQuery) {
    this.need(u, 'ledger.quarterly', 'view');
    const { all, suppliers, payments } = await this.load();
    const years = this.yearsOf(all, (i) => !i.isReturn && Number(i.withheld || 0) > 0);
    const year = f.year && years.includes(Number(f.year)) ? Number(f.year) : years[0];
    const period = f.period ?? 'Q1';
    const base = all.filter((i) => !i.isReturn && !i.cancelled && Number(i.withheld || 0) > 0 && this.inPeriod(i, year, period, f.from, f.to));
    const paid = paidByInvoice(payments as never), returned = returnedByInvoice(all);
    const rows = filterInvoices(base, { q: f.q, supplierId: f.supplierId, month: f.month, category: f.category, project: f.project, min: f.min, max: f.max, sort: f.sort || 'old' }, suppliers, paid, todayIso(), returned);
    const out = rows.map((i) => { const n = noticeAmounts(i, all); return { ...this.row(i, suppliers, paid, returned), noticeBase: n.baseValue, noticeWithheld: n.withheld }; });
    return {
      years, year, period, options: this.options(all, suppliers),
      totals: { count: out.length, base: out.reduce((a, b) => a + b.noticeBase, 0), withheld: out.reduce((a, b) => a + b.noticeWithheld, 0) },
      hasPostReturn: rows.some((i) => !!(i as J).postReturnWht), rows: out,
    };
  }

  /** التقارير الدورية للفواتير (pages-reports.js) */
  async periodic(u: AuthUser, f: InvoiceReportQuery) {
    this.need(u, 'ledger.reports', 'view');
    const { all, suppliers, payments } = await this.load();
    const years = this.yearsOf(all, () => true);
    const year = f.year && years.includes(Number(f.year)) ? Number(f.year) : years[0];
    const period = f.period ?? 'Q1';
    const base = all.filter((i) => this.inPeriod(i, year, period, f.from, f.to));
    const paid = paidByInvoice(payments as never), returned = returnedByInvoice(all);
    const rows = filterInvoices(base, { q: f.q, supplierId: f.supplierId, month: f.month, category: f.category, project: f.project, kind: f.kind, status: f.status, withheld: f.withheld, min: f.min, max: f.max, sort: f.sort || 'new' }, suppliers, paid, todayIso(), returned);
    const sum = (k: string) => rows.reduce((a, b) => a + Number(b[k] || 0), 0);
    return {
      years, year, period, options: this.options(all, suppliers),
      totals: { count: rows.length, base: sum('baseValue'), vat: sum('vat'), stamp: sum('stampDuty'), withheld: sum('withheld'), net: rows.reduce((a, b) => a + Number(b.netInvoice || 0) * (b.isReturn ? -1 : 1), 0) },
      rows: rows.map((i) => this.row(i, suppliers, paid, returned)),
    };
  }

  // ---------------- الأرشيف ----------------
  private paperLabel(a: J) { return s(a.docTypeLabel) || (a.docType ? DOC_TYPES[s(a.docType)] ?? s(a.docType) : '') || s(a.subject) || 'مستند'; }
  private paperKind(a: J) {
    const mime = s(a.mime || a.type).toLowerCase(), ext = s(a.name).split('.').pop()?.toLowerCase() ?? '';
    if (/^(jpg|jpeg|png|gif|webp|bmp)$/.test(ext) || mime.startsWith('image/')) return 'image';
    if (ext === 'pdf' || mime.includes('pdf')) return 'pdf';
    if (/^(xls|xlsx|csv)$/.test(ext)) return 'excel';
    return 'other';
  }
  private attNames(list: unknown) { return Array.isArray(list) ? list.map((a: J) => s(a?.name)).join(' ') : ''; }

  /** قايمة الموردين في الأرشيف (archiveSuppliersView) */
  async archiveList(u: AuthUser, f: ArchiveListQuery) {
    this.need(u, 'ledger.archive', 'view');
    const { all, suppliers, payments } = await this.load();
    const newAtt = await this.newAttachmentCounts();
    const tokens = searchTokens(f.q);
    const invNo = new Map(all.map((i) => [i.id, s(i.invoiceNo)]));
    const docLabels = new Set<string>(Object.values(DOC_TYPES));
    const out: J[] = [];
    for (const sup of suppliers.values()) {
      let invs = all.filter((i) => i.supplierId === sup.id && !i.cancelled);
      let pays = payments.filter((p) => p.supplierId === sup.id);
      let atts = (Array.isArray(sup.attachments) ? sup.attachments : []).filter(Boolean) as J[];
      atts.forEach((a) => docLabels.add(this.paperLabel(a)));
      if (f.year) {
        invs = invs.filter((i) => s(i.date).slice(0, 4) === f.year);
        pays = pays.filter((p) => s(p.date).slice(0, 4) === f.year);
        atts = atts.filter((a) => s(a.addedAt).slice(0, 4) === f.year);
        if (!invs.length && !pays.length && !atts.length) continue;
      }
      const c = { papers: atts.length + (f.year ? 0 : newAtt.get(sup.id) ?? 0), invoices: invs.length, payments: pays.length, notices: invs.filter((i) => !i.isReturn && Number(i.withheld) > 0).length, total: 0 };
      c.total = c.papers + c.invoices + c.payments + c.notices;
      if (f.content === 'empty' && c.total > 0) continue;
      if (f.content && f.content !== 'empty' && !c[f.content as 'papers']) continue;
      if (f.doc && !atts.some((a) => this.paperLabel(a) === f.doc)) continue;
      const hints: string[] = [];
      if (tokens.length) {
        const base = searchSupplierText(sup);
        const parts = [
          ...invs.map((i) => ({ lbl: `فاتورة ${s(i.invoiceNo)}`, t: searchNorm([searchFlatten(i, 0), searchDateText(i.date), this.attNames(i.attachments)].join(' ')) })),
          ...pays.map((p) => ({ lbl: `دفعة #${p.paymentNo ?? ''}`, t: searchNorm(['دفعة', searchFlatten(p, 0), searchDateText(p.date), invNo.get(s(p.invoiceId)) ?? '', this.attNames(p.attachments)].join(' ')) })),
          ...atts.map((a) => ({ lbl: `مستند: ${s(a.name) || this.paperLabel(a)}`, t: searchNorm(`${s(a.name)} ${this.paperLabel(a)}`) })),
        ];
        let ok = true;
        for (const tok of tokens) {
          if (base.includes(tok)) continue;
          const hit = parts.find((p) => p.t.includes(tok));
          if (!hit) { ok = false; break; }
          if (!hints.includes(hit.lbl)) hints.push(hit.lbl);
        }
        if (!ok) continue;
      }
      let last = '';
      [...invs.map((i) => i.date), ...pays.map((p) => p.date), ...atts.map((a) => a.addedAt)].forEach((d) => { const t = s(d).slice(0, 10); if (t > last) last = t; });
      out.push({ id: sup.id, name: s(sup.name), taxId: s(sup.taxId), counts: c, hints: hints.slice(0, 3), last });
    }
    const byName = (a: J, b: J) => a.name.localeCompare(b.name, 'ar');
    if (f.sort === 'files') out.sort((a, b) => b.counts.total - a.counts.total || byName(a, b));
    else if (f.sort === 'recent') out.sort((a, b) => s(b.last).localeCompare(s(a.last)) || byName(a, b));
    else out.sort(byName);
    const years = [...new Set([...all.map((i) => s(i.date).slice(0, 4)), ...payments.map((p) => s(p.date).slice(0, 4))].filter((y) => /^\d{4}$/.test(y)))].sort((a, b) => b.localeCompare(a));
    return { years, docTypes: [...docLabels].sort((a, b) => a.localeCompare(b, 'ar')), suppliers: out };
  }

  private async newAttachmentCounts(): Promise<Map<string, number>> {
    const rows: { owner_id: string; n: string }[] = await this.ds.query(`SELECT owner_id, count(*) AS n FROM attachments WHERE owner_collection = 'ledger.suppliers' AND deleted_at IS NULL AND superseded_at IS NULL GROUP BY owner_id`);
    return new Map(rows.map((r) => [r.owner_id, Number(r.n)]));
  }

  /** مجلد مورد واحد بالمجلدات الأربعة (renderArchiveSupplierHome + renderSub*). الفلترة جوه المجلد في الشاشة */
  async archiveSupplier(u: AuthUser, id: string) {
    this.need(u, 'ledger.archive', 'view');
    const { all, suppliers, payments } = await this.load();
    const sup = suppliers.get(id);
    if (!sup) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المورد غير موجود' });
    const paid = paidByInvoice(payments as never), returned = returnedByInvoice(all);
    const invNo = new Map(all.map((i) => [i.id, s(i.invoiceNo)]));
    const files: { id: string; filename: string; mime: string; created_at: Date }[] = await this.ds.query(
      `SELECT id, filename, mime, created_at FROM attachments WHERE owner_collection = 'ledger.suppliers' AND owner_id = $1 AND deleted_at IS NULL AND superseded_at IS NULL ORDER BY created_at DESC`, [id]);
    const legacy = ((Array.isArray(sup.attachments) ? sup.attachments : []).filter(Boolean) as J[])
      .map((a) => ({ source: 'legacy', id: s(a.id), name: s(a.name || a.storedName) || 'ملف', label: this.paperLabel(a), kind: this.paperKind(a), addedAt: s(a.addedAt) }));
    const fresh = files.map((a) => ({ source: 'app', id: a.id, name: a.filename, label: 'مستند', kind: this.paperKind({ name: a.filename, mime: a.mime }), addedAt: new Date(a.created_at).toISOString() }));
    const mine = all.filter((i) => i.supplierId === id);
    return {
      supplier: { id, name: s(sup.name), taxId: s(sup.taxId), commercialReg: s(sup.commercialReg), phone: s(sup.phone) },
      papers: [...legacy, ...fresh],
      invoices: mine.filter((i) => !i.cancelled).map((i) => ({ ...this.row(i, suppliers, paid, returned), searchText: searchInvoiceText(i, sup) })),
      payments: payments.filter((p) => p.supplierId === id).map((p) => ({
        id: p.id, paymentNo: p.paymentNo ?? null, date: s(p.date), amount: Number(p.amount || 0), method: s(p.method), direction: p.direction === 'collect' ? 'collect' : 'pay',
        invoiceId: s(p.invoiceId), invoiceNo: invNo.get(s(p.invoiceId)) ?? '', transferRef: s(p.transferRef), notes: s(p.notes), attachments: Array.isArray(p.attachments) ? p.attachments.length : 0,
      })),
      notices: mine.filter((i) => !i.isReturn && !i.cancelled && Number(i.withheld) > 0).map((i) => { const n = noticeAmounts(i, all); return { ...this.row(i, suppliers, paid, returned), noticeBase: n.baseValue, noticeWithheld: n.withheld }; }),
    };
  }

  // ---------------- الاقتراحات ----------------
  private async docs(keys: string[]): Promise<Map<string, unknown[]>> {
    const rows: { key: string; data: unknown }[] = await this.ds.query(`SELECT key, data FROM docs WHERE key = ANY($1::text[])`, [keys]);
    return new Map(rows.map((r) => [r.key, Array.isArray(r.data) ? r.data : []]));
  }
  private strs(m: Map<string, unknown[]>, k: string) { return (m.get(k) ?? []).map(s).filter(Boolean); }
  private async write(u: AuthUser, docs: DocChangeDto[]) {
    const res = await this.data.sync(u, { docs } as never);
    const c = (res as unknown as { conflicts?: unknown[]; docConflicts?: unknown[] });
    if ((c.docConflicts ?? []).length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'القايمة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
  }
  private delta(key: string, add: unknown[] = [], remove: unknown[] = []): DocChangeDto { return { key, op: 'arrayDelta', baseRev: 0, add, remove } as DocChangeDto; }

  /** الاقتراحات: التصنيفات (بعدد وإجمالي فواتيرها)، والمشاريع، وأصناف وأكواد مورد واحد (buildItemLinkMaps) */
  async suggestions(u: AuthUser, supplierId?: string) {
    this.need(u, 'ledger.categories', 'view');
    const d = await this.docs(['ledger.hiddenSuggestions', 'ledger.customCategories', 'ledger.hiddenProjects', 'ledger.customProjects', 'ledger.customLinkedItems']);
    const { all, suppliers } = await this.load();
    const hidden = new Set(this.strs(d, 'ledger.hiddenSuggestions'));
    const custom = new Set(this.strs(d, 'ledger.customCategories'));
    const cats = new Set(CATEGORY_SUGGESTIONS.filter((c) => !hidden.has(c)));
    custom.forEach((c) => cats.add(c));
    all.forEach((i) => { if (i.category) cats.add(s(i.category)); });
    const categories = [...cats].sort((a, b) => a.localeCompare(b, 'ar')).map((name) => {
      const invs = all.filter((i) => i.category === name);
      return { name, count: invs.length, total: invs.reduce((a, b) => a + Number(b.netInvoice || 0), 0), builtin: CATEGORY_SUGGESTIONS.includes(name), custom: custom.has(name) };
    });
    const hiddenP = new Set(this.strs(d, 'ledger.hiddenProjects'));
    const projs = new Set<string>();
    this.strs(d, 'ledger.customProjects').forEach((c) => { if (!hiddenP.has(c)) projs.add(c); });
    all.forEach((i) => { if (i.project && !hiddenP.has(s(i.project))) projs.add(s(i.project)); });
    const projects = [...projs].sort((a, b) => a.localeCompare(b, 'ar')).map((name) => ({ name, count: all.filter((i) => i.project === name).length }));
    let items: J[] = [];
    if (supplierId) {
      const linked = (d.get('ledger.customLinkedItems') ?? []).filter((x): x is J => !!x && typeof x === 'object' && s((x as J).supplierId) === supplierId);
      items = linked.map((li) => ({ id: s(li.id), source: 'saved', desc: s(li.desc), supplierCode: s(li.supplierCode), internalCode: s(li.internalCode), itemDescription: s(li.itemDescription), unitPrice: s(li.unitPrice) }));
      for (const info of this.itemsFromInvoices(all, supplierId, linked).values()) {
        if (items.some((r) => r.desc === info.desc && r.supplierCode === info.supplierCode && r.internalCode === info.internalCode)) continue;
        items.push({ id: null, source: 'invoices', ...info });
      }
    }
    return {
      categories, projects, items,
      suppliers: [...suppliers.values()].map((x) => ({ id: x.id, name: s(x.name) })).sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    };
  }

  /** buildItemLinkMaps(supplierId).byDesc: من الأحدث، والأكمل يكسب */
  private itemsFromInvoices(all: Inv[], sid: string, linked: J[]) {
    const byDesc = new Map<string, J>();
    const score = (o: J) => ['desc', 'supplierCode', 'internalCode', 'itemDescription', 'unitPrice'].filter((k) => o[k]).length;
    const put = (info: J) => { if (!info.desc) return; const prev = byDesc.get(info.desc); if (!prev || score(info) >= score(prev)) byDesc.set(info.desc, info); };
    const invs = all.filter((i) => s(i.supplierId) === sid).sort((a, b) => s(b.date).localeCompare(s(a.date)) || s(b.id).localeCompare(s(a.id)));
    for (const inv of invs) {
      const col = (k: string) => s(inv[k]).split('\n');
      const [d, sc, ic, idesc, up] = ['description', 'supplierItemCode', 'internalCode', 'itemDescription', 'unitPrice'].map(col);
      const n = Math.max(d.length, sc.length, ic.length, idesc.length, up.length);
      for (let i = 0; i < n; i++) {
        const info = { desc: (d[i] ?? '').trim(), supplierCode: (sc[i] ?? '').trim(), internalCode: (ic[i] ?? '').trim(), itemDescription: (idesc[i] ?? '').trim(), unitPrice: (up[i] ?? '').trim() };
        if (!info.desc && !info.supplierCode && !info.internalCode && !info.itemDescription) continue;
        put(info);
      }
    }
    for (const li of linked) put({ desc: s(li.desc).trim(), supplierCode: s(li.supplierCode).trim(), internalCode: s(li.internalCode).trim(), itemDescription: s(li.itemDescription).trim(), unitPrice: s(li.unitPrice).trim() });
    return byDesc;
  }

  async addCategory(u: AuthUser, dto: NameDto) {
    this.need(u, 'ledger.categories', 'add');
    const name = dto.name.trim();
    if (!name) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اكتب اسم التصنيف' });
    const listed = (await this.suggestions(u)).categories.some((c) => c.name === name);
    if (!listed) await this.write(u, [this.delta('ledger.customCategories', [name])]);
    return { name, added: !listed };
  }
  /** ق-2: من القايمة بس. التصنيف المستخدم في فواتير بيفضل ظاهر طول ما الفواتير عليه */
  async deleteCategory(u: AuthUser, name: string) {
    this.need(u, 'ledger.categories', 'delete');
    const docs = [this.delta('ledger.customCategories', [], [name])];
    if (CATEGORY_SUGGESTIONS.includes(name)) docs.push(this.delta('ledger.hiddenSuggestions', [name]));
    await this.write(u, docs);
    const { all } = await this.load();
    return { name, usedCount: all.filter((i) => i.category === name).length };
  }
  async addProject(u: AuthUser, dto: NameDto) {
    this.need(u, 'ledger.categories', 'add');
    const name = dto.name.trim();
    if (!name) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اكتب اسم المشروع' });
    await this.write(u, [this.delta('ledger.customProjects', [name]), this.delta('ledger.hiddenProjects', [], [name])]);
    return { name };
  }
  /** ق-2: الاسم الجديد بيحل محل القديم في الاقتراحات، والقديم بيستخبى. الفواتير بتفضل بالاسم القديم */
  async renameProject(u: AuthUser, dto: RenameDto) {
    this.need(u, 'ledger.categories', 'edit');
    const from = dto.from.trim(), to = dto.to.trim();
    if (!to || to === from) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اكتب اسم جديد مختلف' });
    await this.write(u, [this.delta('ledger.customProjects', [to], [from]), this.delta('ledger.hiddenProjects', [from], [to])]);
    const { all } = await this.load();
    return { from, to, usedCount: all.filter((i) => i.project === from).length };
  }
  async deleteProject(u: AuthUser, name: string) {
    this.need(u, 'ledger.categories', 'delete');
    await this.write(u, [this.delta('ledger.customProjects', [], [name]), this.delta('ledger.hiddenProjects', [name])]);
    const { all } = await this.load();
    return { name, usedCount: all.filter((i) => i.project === name).length };
  }

  /** saveCustomLinkedItem (helpers.js:822): الصنف المربوط + الأكواد بتتضاف لقوايم الاقتراحات العامة */
  async saveItem(u: AuthUser, editId: string | null, dto: LinkedItemDto) {
    this.need(u, 'ledger.categories', editId ? 'edit' : 'add');
    const t = (v?: string) => s(v).trim();
    const rec = { id: editId ?? `li_${Date.now().toString(36)}${randomBytes(2).toString('hex')}`, desc: t(dto.desc), supplierCode: t(dto.supplierCode), internalCode: t(dto.internalCode), itemDescription: t(dto.itemDescription), unitPrice: t(dto.unitPrice), supplierId: dto.supplierId };
    if (!rec.desc && !rec.supplierCode && !rec.internalCode) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اكتب اسم الصنف أو أحد الأكواد' });
    const { suppliers } = await this.load();
    if (!suppliers.has(dto.supplierId)) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اختار المورد أولاً' });
    const cur = (await this.docs(['ledger.customLinkedItems'])).get('ledger.customLinkedItems') ?? [];
    const old = editId ? cur.find((x) => !!x && (x as J).id === editId) : undefined;
    if (editId && !old) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الاقتراح غير موجود' });
    const docs = [this.delta('ledger.customLinkedItems', [rec], old ? [old] : [])];
    const remember: [string, string][] = [['desc', 'ledger.customItemNames'], ['supplierCode', 'ledger.customSupplierItemCodes'], ['internalCode', 'ledger.customInternalCodes'], ['itemDescription', 'ledger.customItemDescriptions']];
    for (const [f, key] of remember) if (rec[f as keyof typeof rec]) docs.push(this.delta(key, [rec[f as keyof typeof rec]]));
    await this.write(u, docs);
    return rec;
  }
  async deleteItem(u: AuthUser, id: string) {
    this.need(u, 'ledger.categories', 'delete');
    const cur = (await this.docs(['ledger.customLinkedItems'])).get('ledger.customLinkedItems') ?? [];
    const old = cur.filter((x) => !!x && (x as J).id === id);
    if (!old.length) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الاقتراح غير موجود' });
    await this.write(u, [this.delta('ledger.customLinkedItems', [], old)]);
    return { id };
  }
}

@ApiTags('v1 supplier-extras')
@ApiBearerAuth()
@Controller('v1')
export class SupplierExtrasController {
  constructor(private readonly svc: SupplierExtrasService) {}
  @Get('supplier-reports/withholding') @ApiOperation({ summary: 'تقرير إشعارات الخصم (13م.3): السنة والربع، والمبالغ بعد طرح المرتجعات المربوطة (ق-1)' })
  withholding(@CurrentUser() u: AuthUser, @Query() q: InvoiceReportQuery) { return this.svc.withholding(u, q); }
  @Get('supplier-reports/periodic') @ApiOperation({ summary: 'التقارير الدورية للفواتير (13م.3): السنة والربع والفلاتر والإجماليات' })
  periodic(@CurrentUser() u: AuthUser, @Query() q: InvoiceReportQuery) { return this.svc.periodic(u, q); }
  @Get('supplier-archive') @ApiOperation({ summary: 'أرشيف الموردين (13م.3): الموردين بعدد محتوى كل مجلد' })
  archive(@CurrentUser() u: AuthUser, @Query() q: ArchiveListQuery) { return this.svc.archiveList(u, q); }
  @Get('supplier-archive/:id') @ApiOperation({ summary: 'مجلد مورد: أوراقه وفواتيره ودفعاته وإشعارات الخصم' })
  archiveSupplier(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.archiveSupplier(u, id); }
  @Get('suggestions') @ApiOperation({ summary: 'الاقتراحات (13م.3): التصنيفات والمشاريع وأصناف وأكواد مورد' })
  suggestions(@CurrentUser() u: AuthUser, @Query('supplierId') supplierId?: string) { return this.svc.suggestions(u, supplierId || undefined); }
  @Post('suggestions/categories') addCategory(@CurrentUser() u: AuthUser, @Body() dto: NameDto) { return this.svc.addCategory(u, dto); }
  @Delete('suggestions/categories') @ApiOperation({ summary: 'حذف تصنيف من القايمة بس (ق-2): الفواتير مابتتغيّرش' })
  deleteCategory(@CurrentUser() u: AuthUser, @Query() dto: NameDto) { return this.svc.deleteCategory(u, dto.name); }
  @Post('suggestions/projects') addProject(@CurrentUser() u: AuthUser, @Body() dto: NameDto) { return this.svc.addProject(u, dto); }
  @Patch('suggestions/projects') @ApiOperation({ summary: 'تغيير اسم مشروع في القايمة بس (ق-2)' })
  renameProject(@CurrentUser() u: AuthUser, @Body() dto: RenameDto) { return this.svc.renameProject(u, dto); }
  @Delete('suggestions/projects') deleteProject(@CurrentUser() u: AuthUser, @Query() dto: NameDto) { return this.svc.deleteProject(u, dto.name); }
  @Post('suggestions/items') addItem(@CurrentUser() u: AuthUser, @Body() dto: LinkedItemDto) { return this.svc.saveItem(u, null, dto); }
  @Patch('suggestions/items/:id') updateItem(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: LinkedItemDto) { return this.svc.saveItem(u, id, dto); }
  @Delete('suggestions/items/:id') deleteItem(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.deleteItem(u, id); }
}

@Module({ imports: [DataModule], controllers: [SupplierExtrasController], providers: [SupplierExtrasService] })
export class SupplierExtrasModule {}
