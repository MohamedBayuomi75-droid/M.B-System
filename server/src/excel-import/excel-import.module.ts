import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsObject } from 'class-validator';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { hasPagePermission } from '../authz/effective-permissions';
import { sharedRows } from '../common/coalesce';
import { Idempotent } from '../common/idempotency';
import { DailiesModule } from '../dailies/dailies.module';
import { DailiesService } from '../dailies/dailies.service';
import { LeavesModule } from '../leaves/leaves.module';
import { LeavesService } from '../leaves/leaves.service';
import { PartiesModule } from '../parties/parties.module';
import { PartiesService } from '../parties/parties.service';
import { normName } from '../projects/project-rules';
import { WarehousesModule } from '../warehouses/warehouses.module';
import { WarehousesService } from '../warehouses/warehouses.service';

/**
 * D4 — استيراد Excel (من نسخة سطح المكتب 1.3.96، «استيراد إكسيل — أنواع إضافية») بشكل ERP:
 * - الملف بيتقرا في المتصفح، والسيرفر بياخد الصفوف **المرتبطة بالأعمدة** بس. **التحقق والمعاينة على السيرفر** (مش في الواجهة): الصف الناقص أو
 *   الغلط بيتعرض بسببه، والمكرر بيتخطى، ومفيش حاجة بتتكتب في المعاينة.
 * - التأكيد بيكتب كل صف صالح **عن طريق خدمة النظام الأصلية** (نفس الصلاحيات والكود التلقائي ومنع التكرار والمراجعة) — مفيش كتابة مباشرة في البيانات.
 *   الصف اللي خدمة النظام ترفضه بيتحسب «مرفوض» بسببها ومايوقفش الباقي.
 * - مستثنى عمدًا: **تكلفة الصنف** (متوسط التكلفة بيتحسب من الاستلامات، فاستيرادها بيبوّظ تقييم المخزون)، و**المصروفات** (مبالغ مالية — دفعة لوحدها).
 * - السقف 2000 صف في الطلب. الصلاحية: «إضافة» في صفحة النوع.
 */
type Row = Record<string, string>;
interface Field { key: string; label: string; required?: boolean }
interface Checked { error?: string; dup?: string; label?: string; apply?: () => Promise<void> }
interface Adapter {
  id: string; label: string; page: string; fields: Field[];
  load(u: AuthUser, svc: ExcelImportService): Promise<(row: Row, line: number) => Checked>;
}

const MAX_ROWS = 2000;
const AR = '٠١٢٣٤٥٦٧٨٩', FA = '۰۱۲۳۴۵۶۷۸۹';
const latin = (v: string) => v.replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/[۰-۹]/g, (d) => String(FA.indexOf(d)));
/** تنظيف النص من غير تغيير الأرقام (الأسماء والأكواد بتفضل زي ما اتكتبت)؛ التحويل للأرقام اللاتينية للحقول الرقمية والتاريخ والوقت بس */
const clean = (v: unknown) => String(v ?? '').replace(/[‎‏‪-‮⁦-⁩]/g, '').trim().slice(0, 500);
const pad = (n: number) => String(n).padStart(2, '0');
/** تاريخ من: yyyy-mm-dd، أو d/m/yyyy (يوم الأول، زي مصر)، أو رقم تسلسلي من Excel. غير كده ← null */
export function importDate(v: unknown): string | null {
  const s = latin(clean(v));
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  let y: number, mo: number, d: number;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else if (/^\d{5}(\.\d+)?$/.test(s) && +s > 20000 && +s < 80000) { const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000); y = dt.getUTCFullYear(); mo = dt.getUTCMonth() + 1; d = dt.getUTCDate(); }
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
const timeOf = (v: string): string | null => { if (!v) return ''; const m = latin(clean(v)).match(/^(\d{1,2}):(\d{2})/); return m && +m[1] < 24 && +m[2] < 60 ? `${pad(+m[1])}:${m[2]}` : null; };
const pick = (v: string, table: [RegExp, string][], dflt: string): string | null => { const s = clean(v); if (!s) return dflt; for (const [re, code] of table) if (re.test(s)) return code; return null; };
const ATT_STATUS: [RegExp, string][] = [[/غائب|غياب|absent/i, 'absent'], [/متأخر|تأخير|late/i, 'late'], [/نصف|half/i, 'half'], [/عطلة|اجازة رسمية|holiday/i, 'holiday'], [/حاضر|حضور|present/i, 'present']];
const LEAVE_TYPE: [RegExp, string][] = [[/سنوي|annual/i, 'annual'], [/مرض|sick/i, 'sick'], [/بدون|unpaid/i, 'unpaid'], [/أمومة|امومة|maternity/i, 'maternity'], [/طارئ|emergency/i, 'emergency'], [/أخرى|اخرى|other/i, 'other']];
const LEAVE_STATUS: [RegExp, string][] = [[/مرفوض|reject/i, 'rejected'], [/انتظار|معلق|pending/i, 'pending'], [/معتمد|موافق|approved/i, 'approved']];
/** رسالة الخطأ من استثناء خدمة النظام (HttpException) */
const why = (e: unknown): string => { const r = (e as { response?: { message?: unknown } })?.response; const m = r?.message; return Array.isArray(m) ? m.join('، ') : String(m || (e as Error)?.message || 'مرفوض'); };

const ADAPTERS: Adapter[] = [
  {
    id: 'customers', label: 'العملاء', page: 'clients.customers',
    fields: [{ key: 'name', label: 'اسم العميل', required: true }, { key: 'code', label: 'كود العميل' }, { key: 'phone', label: 'التليفون' }, { key: 'email', label: 'البريد الإلكتروني' }, { key: 'city', label: 'المدينة' },
      { key: 'category', label: 'التصنيف' }, { key: 'taxId', label: 'الرقم الضريبي' }, { key: 'address', label: 'العنوان' }, { key: 'openingBalance', label: 'رصيد أول المدة' }, { key: 'notes', label: 'ملاحظات' }],
    async load(u, s) {
      const ex = await sharedRows(s.ds, 'clients.customers');
      const names = new Set(ex.map((r) => normName(r.data.name))), codes = new Set(ex.map((r) => clean(r.data.code).toLowerCase()).filter(Boolean)), taxes = new Set(ex.map((r) => clean(r.data.taxId)).filter(Boolean));
      return (r) => {
        const name = clean(r.name); if (!name) return { error: 'الاسم فارغ' };
        const code = clean(r.code), tax = clean(r.taxId), key = normName(name);
        if (names.has(key) || (code && codes.has(code.toLowerCase())) || (tax && taxes.has(tax))) return { dup: name };
        const ob = latin(clean(r.openingBalance)).replace(/[,٬\s]/g, '').replace(/٫/g, '.');
        if (ob && !/^-?\d+(\.\d+)?$/.test(ob)) return { error: 'رصيد أول المدة غير رقمي' };
        names.add(key); if (code) codes.add(code.toLowerCase()); if (tax) taxes.add(tax);
        return { label: name, apply: async () => { await s.parties.createCustomer(u, { name, code, phone: clean(r.phone), email: clean(r.email), city: clean(r.city), category: clean(r.category), taxId: tax, address: clean(r.address), notes: clean(r.notes), ...(ob ? { openingBalance: ob } : {}) } as never); } };
      };
    },
  },
  {
    id: 'whItems', label: 'أصناف المخازن', page: 'warehouses.home',
    fields: [{ key: 'name', label: 'اسم الصنف', required: true }, { key: 'code', label: 'كود الصنف' }, { key: 'unit', label: 'الوحدة' }, { key: 'category', label: 'التصنيف' }, { key: 'minQty', label: 'حد الطلب' }, { key: 'notes', label: 'ملاحظات' }],
    async load(u, s) {
      const ex = await sharedRows(s.ds, 'warehouses.items');
      const names = new Set(ex.map((r) => normName(r.data.name))), codes = new Set(ex.map((r) => clean(r.data.code).toLowerCase()).filter(Boolean));
      return (r) => {
        const name = clean(r.name); if (!name) return { error: 'الاسم فارغ' };
        const code = clean(r.code), key = normName(name);
        if (names.has(key) || (code && codes.has(code.toLowerCase()))) return { dup: name };
        const min = latin(clean(r.minQty)).replace(/[,٬\s]/g, '').replace(/٫/g, '.');
        if (min && (!/^\d+(\.\d{1,5})?$/.test(min))) return { error: 'حد الطلب غير صالح (رقم موجب بحد أقصى 5 خانات عشرية)' };
        names.add(key); if (code) codes.add(code.toLowerCase());
        return { label: name, apply: async () => { await s.warehouses.createItem(u, { name, code, unit: clean(r.unit), category: clean(r.category), notes: clean(r.notes), ...(min ? { minQty: min } : {}) } as never); } };
      };
    },
  },
  {
    id: 'attendance', label: 'حضور الموظفين', page: 'attendance',
    fields: [{ key: 'personName', label: 'اسم الموظف', required: true }, { key: 'date', label: 'التاريخ', required: true }, { key: 'status', label: 'الحالة (حاضر/غائب/متأخر/نصف يوم/عطلة)' }, { key: 'checkIn', label: 'وقت الحضور' }, { key: 'checkOut', label: 'وقت الانصراف' }, { key: 'notes', label: 'ملاحظات' }],
    async load(u, s) {
      const [emps, att] = await Promise.all([sharedRows(s.ds, 'employees'), sharedRows(s.ds, 'attendance')]);
      const people = s.index(emps);
      const have = new Set(att.map((a) => `${a.data.employeeId}|${a.data.date}`));
      return (r) => {
        const p = people(clean(r.personName)); if ('error' in p) return { error: p.error };
        const date = importDate(r.date); if (!date) return { error: 'تاريخ غير صالح' };
        const st = pick(r.status, ATT_STATUS, 'present'); if (!st) return { error: `حالة غير معروفة: ${clean(r.status)}` };
        const ci = timeOf(r.checkIn), co = timeOf(r.checkOut); if (ci === null || co === null) return { error: 'وقت غير صالح (ساعة:دقيقة)' };
        const key = `${p.id}|${date}`; if (have.has(key)) return { dup: `${clean(r.personName)} ${date}` };
        have.add(key);
        return { label: `${clean(r.personName)} — ${date}`, apply: async () => { await s.dailies.attCreate(u, { employeeId: p.id, date, status: st, checkIn: ci, checkOut: co, notes: clean(r.notes) } as never); } };
      };
    },
  },
  {
    id: 'leaves', label: 'الإجازات', page: 'leaves',
    fields: [{ key: 'personName', label: 'اسم الموظف', required: true }, { key: 'type', label: 'نوع الإجازة' }, { key: 'from', label: 'من تاريخ', required: true }, { key: 'to', label: 'إلى تاريخ', required: true }, { key: 'status', label: 'الحالة (معتمدة/قيد الانتظار/مرفوضة)' }, { key: 'notes', label: 'السبب / ملاحظات' }],
    async load(u, s) {
      const [emps, lv] = await Promise.all([sharedRows(s.ds, 'employees'), sharedRows(s.ds, 'leaves')]);
      const people = s.index(emps);
      const have = new Set(lv.map((l) => `${l.data.personId || l.data.employeeId}|${l.data.from}|${l.data.to}`));
      const canDecide = hasPagePermission(u.permissions, 'leaves', 'edit');
      return (r) => {
        const p = people(clean(r.personName)); if ('error' in p) return { error: p.error };
        const from = importDate(r.from), to = importDate(r.to); if (!from || !to) return { error: 'تاريخ البداية/النهاية غير صالح' };
        if (to < from) return { error: 'تاريخ النهاية قبل البداية' };
        const type = pick(r.type, LEAVE_TYPE, 'annual'); if (!type) return { error: `نوع إجازة غير معروف: ${clean(r.type)}` };
        const st = pick(r.status, LEAVE_STATUS, 'approved'); if (!st) return { error: `حالة غير معروفة: ${clean(r.status)}` };
        if (st !== 'pending' && !canDecide) return { error: 'الاستيراد بحالة «معتمدة/مرفوضة» محتاج صلاحية تعديل الإجازات' };
        const key = `${p.id}|${from}|${to}`; if (have.has(key)) return { dup: `${clean(r.personName)} ${from}` };
        have.add(key);
        return { label: `${clean(r.personName)} — ${from}`, apply: async () => {
          const l = await s.leaves.create(u, { personKind: 'employee', personId: p.id, type, from, to, reason: clean(r.notes) } as never) as { id: string; rev: number };
          if (st !== 'pending') await s.leaves.decide(u, l.id, l.rev, st as 'approved' | 'rejected');
        } };
      };
    },
  },
];
const byId = (t: string) => ADAPTERS.find((a) => a.id === t);

export class ImportRowsDto {
  @ApiProperty({ description: `الصفوف المرتبطة بأعمدة الحقول (حتى ${MAX_ROWS} صف) — كل صف كائن {مفتاح الحقل: قيمة نصية}`, type: [Object] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_ROWS) @IsObject({ each: true }) rows: Record<string, unknown>[];
}

@Injectable()
export class ExcelImportService {
  constructor(@InjectDataSource() readonly ds: DataSource, readonly parties: PartiesService, readonly warehouses: WarehousesService, readonly dailies: DailiesService,
    readonly leaves: LeavesService, private readonly audit: AuditService) {}

  /** بحث الموظف بالاسم أو الكود: لازم يتطابق مع واحد بس، وغير موجود ← خطأ، ومكرر ← خطأ */
  index(emps: { id: string; data: Record<string, unknown> }[]) {
    const by = new Map<string, string[]>();
    for (const e of emps) for (const k of [normName(e.data.name), normName(e.data.code)]) if (k) by.set(k, [...(by.get(k) || []), e.id]);
    return (name: string): { id: string } | { error: string } => {
      const k = normName(name); if (!k) return { error: 'الاسم فارغ' };
      const hit = [...new Set(by.get(k) || [])];
      return hit.length === 1 ? { id: hit[0] } : { error: hit.length ? `«${name}» مكرر — اكتب الكود بدل الاسم` : `«${name}» غير موجود — أضفه أولاً` };
    };
  }
  private can(u: AuthUser, a: Adapter) { return hasPagePermission(u.permissions, a.page, 'add'); }
  private adapter(u: AuthUser, t: string): Adapter {
    const a = byId(t);
    // 403 قبل 404: اسم نوع غير معروف مايتكشفش لمستخدم مايقدرش يستورد أي نوع
    if (!a) { if (!ADAPTERS.some((x) => this.can(u, x))) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' }); throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'نوع استيراد غير معروف' }); }
    if (!this.can(u, a)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية استيراد هذا النوع' });
    return a;
  }
  types(u: AuthUser) {
    const mine = ADAPTERS.filter((a) => this.can(u, a));
    if (!mine.length) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية استيراد' });
    return { max: MAX_ROWS, types: mine.map((a) => ({ id: a.id, label: a.label, fields: a.fields })) };
  }
  async run(u: AuthUser, type: string, rows: Record<string, unknown>[], commit: boolean, req?: Request) {
    const a = this.adapter(u, type);
    if (rows.length > MAX_ROWS) throw new BadRequestException({ statusCode: 400, code: 'TOO_MANY_ROWS', message: `الحد الأقصى ${MAX_ROWS} صف في المرة` });
    const check = await a.load(u, this);
    const errors: { line: number; error: string }[] = [], dups: { line: number; label: string }[] = [], good: { line: number; label: string; apply: () => Promise<void> }[] = [];
    rows.forEach((raw, i) => {
      const row: Row = {}; for (const f of a.fields) row[f.key] = clean((raw as Row)[f.key]);
      if (Object.values(row).every((v) => !v)) return;
      const c = check(row, i + 1);
      if (c.error) errors.push({ line: i + 1, error: c.error }); else if (c.dup) dups.push({ line: i + 1, label: c.dup }); else if (c.apply) good.push({ line: i + 1, label: c.label || '', apply: c.apply });
    });
    const total = errors.length + dups.length + good.length;
    if (!commit) return { type, label: a.label, commit: false, total, good: good.length, duplicates: dups.length, rejected: errors.length, sample: good.slice(0, 8).map((g) => g.label), errors: errors.slice(0, 100), dups: dups.slice(0, 100) };
    let added = 0;
    for (const g of good) {
      try { await g.apply(); added++; } catch (e) { errors.push({ line: g.line, error: why(e) }); }
    }
    await this.audit.record({ action: `excel-import.${type}`, userId: u.id, username: u.username, entity: type, details: { total, added, duplicates: dups.length, rejected: errors.length }, req });
    return { type, label: a.label, commit: true, total, added, duplicates: dups.length, rejected: errors.length, errors: errors.sort((x, y) => x.line - y.line).slice(0, 100) };
  }
}

@ApiTags('v1 imports')
@ApiBearerAuth()
@Controller('v1/imports')
export class ExcelImportController {
  constructor(private readonly svc: ExcelImportService) {}
  @Get('types') @ApiOperation({ summary: 'أنواع الاستيراد المتاحة للمستخدم بحقولها' })
  types(@CurrentUser() u: AuthUser) { return this.svc.types(u); }
  @Post(':type/preview') @ApiOperation({ summary: 'معاينة الاستيراد: تحقق وكشف مكرر على السيرفر من غير أي كتابة' })
  preview(@CurrentUser() u: AuthUser, @Param('type') type: string, @Body() dto: ImportRowsDto) { return this.svc.run(u, type, dto.rows, false); }
  @Post(':type/commit') @Idempotent() @ApiOperation({ summary: 'تنفيذ الاستيراد: بيكتب الصفوف الصالحة بخدمة النظام الأصلية (Idempotency-Key إلزامي)' })
  commit(@CurrentUser() u: AuthUser, @Param('type') type: string, @Body() dto: ImportRowsDto, @Req() req: Request) { return this.svc.run(u, type, dto.rows, true, req); }
}

@Module({ imports: [PartiesModule, WarehousesModule, DailiesModule, LeavesModule], controllers: [ExcelImportController], providers: [ExcelImportService] })
export class ExcelImportModule {}
