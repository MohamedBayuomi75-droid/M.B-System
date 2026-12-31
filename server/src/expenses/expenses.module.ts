import { BadRequestException, Body, CanActivate, ConflictException, Controller, ExecutionContext, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CurrentUser } from '../authz/decorators';
import { arBase } from '../common/collate';
import { IsMoneyString } from '../common/money.validators';
import { Money } from '../common/money';
import { smartMatch } from '../common/smart-search';
import { sharedRows } from '../common/coalesce';
import type { DocChangeDto, RecordChangeDto } from '../data/data.dto';
import { DataModule } from '../data/data.module';
import { DuesModule } from '../dues/dues.module';
import { DuesService } from '../dues/dues.service';
import { DataService } from '../data/data.service';
import { canManageSettings, inProjectScope } from '../data/policy';
import { projectIdByName } from '../hr-ops/hr-ops-rules';
import { cairoTodayIso } from '../parties/parties.service';
import { departmentsForKind } from '../person-page/person-page-rules';
import {
  addItem, detailLines, EKind, EXP_COLL, EXP_KINDS, EXP_TABS, expensePayload, filterExpenses, itemSuggestions, J, KIND_LABEL, licenseMirror, personName, PERSON_LABEL,
  removeItem, renameItem, SECTION_ICONS, sumAmount, supervisorMirror, tabOf, typeLabel, unify,
} from './expense-rules';

/**
 * 13م.4ج (DEC-0156 م-2): «المصاريف» (pages-ops.js) على نفس السجلات (ق-2):
 * - `expenses`، ومعاها النسخ القديمة زي ما القديمة بتحدّثها: `supervisorExpenses` (مصروف مشرف) و`licenseExpenses` (مصروف معدة في قسم تراخيص).
 *   المصاريف القديمة اللي لسه في supervisorExpenses/licenseExpenses بس بتظهر في القايمة (ensureExpensesUnified)، وأول حفظ ليها بيكتبها في expenses.
 * - الأقسام في `expenseSections` (لكل فئة)، والبنود في `expenseItemPools`/`expenseItemHidden` (لكل فئة).
 * - كل الكتابة من DataService.sync في معاملة واحدة بالـ rev (تعديل من حد تاني = 409)، و«مصروف» في سجل المراجعة، ونطاق المشاريع.
 *   زيادة: `projectId` بيتكتب لما اسم المشروع يطابق مشروع واحد (زي 13م.4ب).
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const uid = () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;
const deny = (m = 'ليس لديك صلاحية') => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: m });
const bad = (m: string) => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: m });
const conflict = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المصروف اتعدّل من حد تاني — حدّث الصفحة' });
const TAB_IDS = EXP_TABS.map((t) => t.id);
type Row = { id: string; rev: number; data: J };
type Act = 'view' | 'add' | 'edit' | 'delete';

export class ExpensesQuery {
  @ApiPropertyOptional({ enum: TAB_IDS }) @IsOptional() @IsIn(TAB_IDS) tab?: string;
  @ApiPropertyOptional({ description: 'القسم (فاضي = الكل)' }) @IsOptional() @IsString() @MaxLength(200) section?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) qName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) qType?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) to?: string;
}
/** صلاحية العرض قبل فحص الاستعلام: من غير صلاحية = 403 مش 400 */
@Injectable()
export class ExpensesViewGuard implements CanActivate {
  canActivate(c: ExecutionContext) {
    const u: AuthUser | undefined = c.switchToHttp().getRequest().user;
    if (!u || !hasPagePermission(u.permissions, 'expenses', 'view')) throw deny();
    return true;
  }
}
/** حدود المصروفات رقابة مالية: مدير النظام أو المدير المالي أو صاحب صلاحية الإعدادات — مش أي حد بيعدّل المصروفات */
@Injectable()
export class ExpenseLimitGuard implements CanActivate {
  canActivate(c: ExecutionContext) {
    const u: AuthUser | undefined = c.switchToHttp().getRequest().user;
    if (!u || !(u.role === 'financeManager' || canManageSettings(u))) throw deny('حد المرفق الإجباري للمدير المالي أو مدير النظام بس');
    return true;
  }
}
export class ExpensesCenterQuery {
  @ApiPropertyOptional({ enum: [...EXP_KINDS, 'general'], description: 'general = مصروف عام من غير شخص أو معدة' }) @IsOptional() @IsIn([...EXP_KINDS, 'general']) kind?: EKind | 'general';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) section?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) project?: string;
  @ApiPropertyOptional({ description: 'بحث في الاسم والبند والبيان' }) @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) to?: string;
  @ApiPropertyOptional({ enum: ['yes', 'no'], description: 'مرحّل في الدفتر أو لا' }) @IsOptional() @IsIn(['yes', 'no']) posted?: 'yes' | 'no';
  @ApiPropertyOptional({ enum: ['yes', 'no'], description: 'ناقص مرفق إجباري (فوق الحد) أو لا' }) @IsOptional() @IsIn(['yes', 'no']) missing?: 'yes' | 'no';
  @ApiPropertyOptional({ enum: ['yes', 'no'], description: 'ليه مرفق أو لا' }) @IsOptional() @IsIn(['yes', 'no']) attached?: 'yes' | 'no';
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{1,5}$/) offset?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{1,3}$/) limit?: string;
}
export class CancelExpenseDto {
  @ApiProperty({ description: 'سبب الإلغاء (إجباري)' }) @IsString() @MinLength(3) @MaxLength(500) reason: string;
}
export class ExpenseSettingsDto {
  @ApiProperty({ description: 'المصروف من المبلغ ده فما فوق لازم له مرفق (إيصال/فاتورة). 0 = مفيش حد' }) @IsMoneyString() attachThreshold: string;
}
export class ExpenseOptionsQuery {
  @ApiProperty({ enum: EXP_KINDS }) @IsIn(EXP_KINDS) kind: EKind;
}
export class ExpenseLineDto {
  @ApiProperty() @IsString() @MaxLength(200) item: string;
  @ApiProperty({ description: 'المبلغ (رقم أو نص)' }) @IsOptional() amount: unknown;
}
export class SaveExpenseDto {
  @ApiProperty({ enum: EXP_KINDS }) @IsIn(EXP_KINDS) personKind: EKind;
  @ApiProperty() @IsString() @MaxLength(80) personId: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) section?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) project?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @ApiPropertyOptional({ description: 'قسم المعدة (المعدات بس)' }) @IsOptional() @IsString() @MaxLength(80) departmentId?: string;
  @ApiProperty({ type: [ExpenseLineDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ExpenseLineDto) lines: ExpenseLineDto[];
}
export class ExpenseSectionDto {
  @ApiProperty({ enum: TAB_IDS }) @IsIn(TAB_IDS) tab: string;
  @ApiProperty({ enum: ['add', 'rename', 'delete'] }) @IsIn(['add', 'rename', 'delete']) op: 'add' | 'rename' | 'delete';
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) name: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) to?: string;
}
export class ExpenseItemDto {
  @ApiProperty({ enum: EXP_KINDS }) @IsIn(EXP_KINDS) kind: EKind;
  @ApiProperty({ enum: ['add', 'remove', 'rename'] }) @IsIn(['add', 'remove', 'rename']) op: 'add' | 'remove' | 'rename';
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) label: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) to?: string;
}

@Injectable()
export class ExpensesService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService, private readonly dues: DuesService) {}

  private rows(c: string, em?: EntityManager): Promise<Row[]> { return sharedRows(this.ds, c, em) as Promise<Row[]>; }
  private async doc(key: string, em: EntityManager = this.ds.manager): Promise<{ data: J; rev: number }> {
    const [r] = await em.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]);
    return { data: r?.data && typeof r.data === 'object' ? r.data : {}, rev: r ? Number(r.rev) : 0 };
  }
  private assert(u: AuthUser, a: Act) { if (!hasPagePermission(u.permissions, 'expenses', a)) throw deny(); }
  private can(u: AuthUser) { const h = (a: Act) => hasPagePermission(u.permissions, 'expenses', a); return { add: h('add'), edit: h('edit'), delete: h('delete') }; }
  /** المصاريف الموحّدة (expenses + القديمة اللي لسه مااتنقلتش) في نطاق المستخدم، ومعاها الصفوف عشان الـ rev */
  private async all(u: AuthUser | null, em?: EntityManager) {
    const [ex, sup, lic] = await Promise.all([this.rows('expenses', em), this.rows('supervisorExpenses', em), this.rows('licenseExpenses', em)]);
    const list = unify(ex.map((r) => ({ ...r.data, id: r.id })), sup.map((r) => ({ ...r.data, id: r.id })), lic.map((r) => ({ ...r.data, id: r.id })))
      .filter((e) => !u || inProjectScope(u, 'expenses', e));
    return { list, rows: { expenses: new Map(ex.map((r) => [r.id, r])), supervisorExpenses: new Map(sup.map((r) => [r.id, r])), licenseExpenses: new Map(lic.map((r) => [r.id, r])) } };
  }
  private async people(em?: EntityManager) {
    const out = {} as Record<EKind, Map<string, J>>;
    await Promise.all(EXP_KINDS.map(async (k) => { out[k] = new Map((await this.rows(EXP_COLL[k], em)).map((r) => [r.id, { ...r.data, id: r.id }])); }));
    return out;
  }
  private nameFn(ppl: Record<EKind, Map<string, J>>) { return (e: J) => personName(e.personKind, e.personId, ppl[e.personKind as EKind]?.get(e.personId)); }
  private row(e: J, name: (e: J) => string) {
    return { id: e.id, personKind: e.personKind, personId: e.personId || '', name: name(e), date: e.date || '', type: typeLabel(e.type), amount: Number(e.amount) || 0, section: e.section || '', project: e.project || '', notes: e.notes || '', virtual: !!e.virtual };
  }

  /**
   * renderExpensesPage بمستوياته: من غير tab = لوحات الفئات الخمسة (العدد والإجمالي)؛ tab من غير section/all = لوحات الأقسام؛
   * وإلا الجدول (قسم أو «الكل») بالفلاتر والإجمالي.
   */
  async list(u: AuthUser, q: ExpensesQuery & { all?: string }) {
    this.assert(u, 'view');
    const [{ list }, ppl, secDoc] = await Promise.all([this.all(u), this.people(), this.doc('expenseSections')]);
    const of = (k: string) => list.filter((e) => e.personKind === k);
    const boards = EXP_TABS.map((t) => ({ ...t, count: of(t.kind).length, total: sumAmount(of(t.kind)) }));
    const base = { today: cairoTodayIso(), can: this.can(u), boards };
    if (!q.tab) return base;
    const tab = tabOf(EXP_TABS.find((t) => t.id === q.tab)!.kind)!;
    const sections: string[] = Array.isArray(secDoc.data[tab.id]) ? secDoc.data[tab.id].map(String) : [];
    const mine = of(tab.kind);
    const sectionBoards = sections.map((s) => { const xs = mine.filter((e) => (e.section || '') === s); return { name: s, icon: SECTION_ICONS[s] || '📁', count: xs.length, total: sumAmount(xs) }; });
    const name = this.nameFn(ppl);
    const rows = filterExpenses(list, tab.kind, { section: q.section, qName: q.qName, qType: q.qType, from: q.from, to: q.to }, name);
    return { ...base, tab: { ...tab, personLabel: PERSON_LABEL[tab.kind] }, sections, sectionBoards, all: { count: mine.length, total: sumAmount(mine) }, total: sumAmount(rows), count: rows.length, rows: rows.map((e) => this.row(e, name)) };
  }
  /**
   * مركز المصروفات: كل الفئات في جدول واحد بفلاتر، ومعاه الإجماليات (حسب الفئة وحسب الشهر) وحالة كل مصروف:
   * مرحّل في الدفتر (رقم القيد) وعدد المرفقات. للقراءة بس — الكتابة من نفس endpoints الإضافة والتعديل.
   */
  async center(u: AuthUser, q: ExpensesCenterQuery) {
    this.assert(u, 'view');
    const [{ list }, ppl] = await Promise.all([this.all(u), this.people()]);
    const name = this.nameFn(ppl);
    const ids = list.map((e) => String(e.id));
    const [posted, files] = await Promise.all([this.postedMap(ids), this.attachmentCounts(ids)]);
    const threshold = await this.threshold();
    const missingOf = (e: J) => threshold.cmp('0') > 0 && Money.of(String(e.amount ?? 0)).cmp(threshold) >= 0 && !(files.get(String(e.id)) ?? 0);
    const qq = String(q.q || '').trim();
    const base = list.filter((e) => (!q.section || (e.section || '') === q.section) && (!q.project || (e.project || '') === q.project)
      && (!q.from || String(e.date || '') >= q.from) && (!q.to || String(e.date || '') <= q.to)
      && (!qq || smartMatch(name(e), qq) || smartMatch(e.type, qq) || smartMatch(e.notes, qq))
      && (!q.missing || missingOf(e) === (q.missing === 'yes')) && (!q.posted || posted.has(String(e.id)) === (q.posted === 'yes')) && (!q.attached || (files.get(String(e.id)) ?? 0) > 0 === (q.attached === 'yes')));
    const isGen = (e: J) => !(EXP_KINDS as readonly string[]).includes(e.personKind);
    const rows = base.filter((e) => !q.kind || (q.kind === 'general' ? isGen(e) : e.personKind === q.kind)).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.id).localeCompare(String(a.id)));
    const byKind: { kind: string; label: string; icon: string; count: number; total: number }[] = EXP_TABS.map((t) => { const xs = base.filter((e) => e.personKind === t.kind); return { kind: t.kind, label: t.label, icon: t.icon, count: xs.length, total: sumAmount(xs) }; });
    { const xs = base.filter(isGen); byKind.push({ kind: 'general', label: 'مصروفات عامة', icon: '🧾', count: xs.length, total: sumAmount(xs) }); }
    const months = new Map<string, number>();
    for (const e of rows) { const m = String(e.date || '').slice(0, 7); if (m) months.set(m, (months.get(m) ?? 0) + (Number(e.amount) || 0)); }
    const byMonth = [...months.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 6).reverse().map(([month, total]) => ({ month, total }));
    const off = Number(q.offset || 0), lim = Math.min(Number(q.limit || 50) || 50, 200);
    const page = rows.slice(off, off + lim).map((e) => ({ ...this.row(e, name), kindLabel: KIND_LABEL[e.personKind as EKind] || 'مصروف عام', journal: posted.get(String(e.id)) ?? '', attachments: files.get(String(e.id)) ?? 0, missingAttachment: missingOf(e) }));
    return { can: this.can(u), today: cairoTodayIso(), total: sumAmount(rows), count: rows.length, unposted: rows.filter((e) => !posted.has(String(e.id))).length, threshold: threshold.toString(), missing: rows.filter(missingOf).length, noFiles: rows.filter((e) => !(files.get(String(e.id)) ?? 0)).length, byKind, byMonth, offset: off, limit: lim, rows: page };
  }
  private async threshold(): Promise<Money> {
    const d = await this.doc('expenseSettings');
    const v = String(d.data.attachThreshold ?? '0');
    try { return Money.of(v); } catch { return Money.of('0'); }
  }
  /** حدّ المرفق الإجباري (إعداد على مستوى النظام) */
  async setSettings(u: AuthUser, dto: ExpenseSettingsDto) {
    if (Money.of(dto.attachThreshold).isNegative()) throw bad('الحد مايبقاش سالب');
    const cur = await this.doc('expenseSettings');
    await this.data.sync(u, { changes: [] }, {
      before: async () => ({ records: [{ collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action: 'تغيير حدّ مرفق المصروفات', details: `${cur.data.attachThreshold ?? '0'} → ${dto.attachThreshold}`, at: new Date().toISOString() } } as RecordChangeDto], docs: [{ key: 'expenseSettings', baseRev: cur.rev, op: 'set', value: { ...cur.data, attachThreshold: Money.of(dto.attachThreshold).toString() } } as DocChangeDto] }),
      after: async (_qr, r) => { if (r.conflicts.length) throw conflict(); },
    });
    return { attachThreshold: Money.of(dto.attachThreshold).toString() };
  }
  /** إلغاء مصروف بسبب إجباري (سلة، مش حذف نهائي). المرحَّل قيده بيتعكس معاه تلقائي */
  async cancel(u: AuthUser, id: string, dto: CancelExpenseDto) {
    this.assert(u, 'delete');
    return this.remove(u, id, dto.reason.trim());
  }
  /** رقم القيد المرحّل لكل مصروف (سلفة أو مصروف عام) */
  private async postedMap(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const r = await this.ds.query(`SELECT j.source_id AS id, min(j.number) AS number FROM gl_journals j WHERE j.source_type IN ('expense-advance', 'expense-general') AND j.status = 'posted' AND j.source_id = ANY($1) GROUP BY j.source_id`, [ids]);
    return new Map(r.map((x: { id: string; number: string }) => [x.id, x.number]));
  }
  private async attachmentCounts(ids: string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const r = await this.ds.query(`SELECT owner_id AS id, count(*)::int AS n FROM attachments WHERE owner_collection = 'expenses' AND owner_id = ANY($1) AND deleted_at IS NULL AND superseded_at IS NULL GROUP BY owner_id`, [ids]);
    return new Map(r.map((x: { id: string; n: number }) => [x.id, x.n]));
  }
  /** «تفاصيل المصروف» (openExpenseDetailModal) */
  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const [{ list, rows }, ppl] = await Promise.all([this.all(u), this.people()]);
    const e = list.find((x) => x.id === id);
    if (!e) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المصروف غير موجود' });
    return { ...this.row(e, this.nameFn(ppl)), kindLabel: KIND_LABEL[e.personKind as EKind] || '', departmentId: e.departmentId || e.categoryId || '', lines: detailLines(e), rev: rows.expenses.get(id)?.rev ?? 0 };
  }
  /** خيارات النافذة: الأشخاص/المعدات، والأقسام، والبنود المقترحة، والمشاريع، وأقسام المعدات */
  async options(u: AuthUser, kind: EKind) {
    if (!(['add', 'edit'] as Act[]).some((a) => hasPagePermission(u.permissions, 'expenses', a))) throw deny();
    const [{ list }, ppl, secDoc, pools, hidden, projects, departments] = await Promise.all([this.all(null), this.people(), this.doc('expenseSections'), this.doc('expenseItemPools'), this.doc('expenseItemHidden'), this.rows('projects'), this.rows('departments')]);
    const tab = tabOf(kind)!;
    const people = [...ppl[kind].values()].filter((p) => inProjectScope(u, EXP_COLL[kind], p)).map((p) => ({ id: p.id, name: personName(kind, p.id, p), code: String(p.code || '') })).sort((a, b) => arBase(a.name, b.name));
    return {
      today: cairoTodayIso(), kind, personLabel: PERSON_LABEL[kind], people, sections: Array.isArray(secDoc.data[tab.id]) ? secDoc.data[tab.id].map(String) : [],
      items: itemSuggestions(kind, pools.data, hidden.data, list),
      projects: projects.filter((r) => inProjectScope(u, 'projects', { ...r.data, id: r.id })).map((r) => String(r.data.name || '').trim()).filter(Boolean).sort(arBase),
      departments: kind === 'equipment' ? departmentsForKind(departments.map((r) => ({ ...r.data, id: r.id })), 'equipment', [...ppl.equipment.values()]).map((d) => ({ id: d.id, name: d.name || '' })) : [],
    };
  }

  /** حفظ (إضافة أو تعديل): expenses + النسخة القديمة + البنود في القايمة + سجل المراجعة، في معاملة واحدة */
  async save(u: AuthUser, id: string | null, dto: SaveExpenseDto, rev?: number) {
    this.assert(u, id ? 'edit' : 'add');
    const eid = id || uid();
    let saved: J = {};
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const em = qr.manager;
        const [{ list, rows }, ppl, projects, pools, hidden] = await Promise.all([this.all(null, em), this.people(em), this.rows('projects', em), this.doc('expenseItemPools', em), this.doc('expenseItemHidden', em)]);
        const cur = id ? list.find((e) => e.id === id) : null;
        if (id && (!cur || !inProjectScope(u, 'expenses', cur))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المصروف غير موجود' });
        const exRow = rows.expenses.get(eid);
        if (id && rev != null && (exRow?.rev ?? 0) !== rev) throw conflict();
        const person = ppl[dto.personKind].get(dto.personId);
        if (dto.personId && (!person || !inProjectScope(u, EXP_COLL[dto.personKind], person))) throw bad(dto.personKind === 'equipment' ? 'اختر المعدة / المركبة من القائمة' : 'اختر الشخص من القائمة');
        const p = expensePayload(dto, cairoTodayIso());
        if (typeof p === 'string') throw bad(p);
        p.projectId = projectIdByName(projects.map((r) => ({ ...r.data, id: r.id })), p.project);
        const rec: J = cur ? { ...cur, ...p } : { id: eid, ...p };
        delete rec.virtual;
        if (cur) await this.dues.assertAdvanceFree(em, 'expenses', eid, rec);
        if (!inProjectScope(u, 'expenses', rec)) throw deny('🔒 المشروع برا نطاق مشاريعك');
        saved = rec;
        const changes: RecordChangeDto[] = [];
        if (exRow) {
          const set: J = {};
          for (const k of Object.keys(rec)) if (k !== 'id' && JSON.stringify(rec[k]) !== JSON.stringify(exRow.data[k])) set[k] = rec[k];
          if (Object.keys(set).length) changes.push({ collection: 'expenses', id: eid, op: 'upsert', baseRev: exRow.rev, set } as RecordChangeDto);
        } else changes.push({ collection: 'expenses', id: eid, op: 'upsert', baseRev: 0, set: rec } as RecordChangeDto);
        // النسخ القديمة زي doSaveExpense / doSaveVexp
        if (p.personKind === 'supervisor') { const r = rows.supervisorExpenses.get(eid); changes.push({ collection: 'supervisorExpenses', id: eid, op: 'upsert', baseRev: r?.rev ?? 0, set: supervisorMirror(eid, p) } as RecordChangeDto); }
        if (p.personKind === 'equipment' && p.isLicense) { const r = rows.licenseExpenses.get(eid); changes.push({ collection: 'licenseExpenses', id: eid, op: 'upsert', baseRev: r?.rev ?? 0, set: licenseMirror(eid, p) } as RecordChangeDto); }
        const eq = p.personKind === 'equipment';
        const who = personName(p.personKind, p.personId, person);
        changes.push({ collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action: cur ? (eq ? 'تعديل مصروف معدة' : 'تعديل مصروف') : (eq ? 'مصروف معدة' : 'مصروف'), details: cur ? p.type : `${who} ${p.amount}`, at: new Date().toISOString() } } as RecordChangeDto);
        // البنود المكتوبة بتتحفظ في قايمة الفئة (savePersonItem / saveVehicleExpenseItem)
        let P = pools.data, H = hidden.data;
        for (const l of p.lines as J[]) { const r = addItem(P, H, p.personKind, l.item); P = { ...P, [p.personKind]: r.pools }; H = { ...H, [p.personKind]: r.hidden }; }
        const docs: DocChangeDto[] = [];
        if (JSON.stringify(P) !== JSON.stringify(pools.data)) docs.push({ key: 'expenseItemPools', baseRev: pools.rev, op: 'set', value: P } as DocChangeDto);
        if (JSON.stringify(H) !== JSON.stringify(hidden.data)) docs.push({ key: 'expenseItemHidden', baseRev: hidden.rev, op: 'set', value: H } as DocChangeDto);
        return { records: changes, docs };
      },
      after: async (_qr, r) => { if (r.conflicts.length || r.applied.some((a) => a.collection === 'expenses' && a.overwrote?.length)) throw conflict(); },
    });
    return saved;
  }
  /** btn-del-exp: من expenses وsupervisorExpenses وlicenseExpenses */
  async remove(u: AuthUser, id: string, reason?: string) {
    this.assert(u, 'delete');
    await this.data.sync(u, { changes: [] }, {
      posted: { cancel: !!reason, reason },
      before: async (qr) => {
        const { list, rows } = await this.all(null, qr.manager);
        const e = list.find((x) => x.id === id);
        if (!e || !inProjectScope(u, 'expenses', e)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المصروف غير موجود' });
        await this.dues.assertAdvanceFree(qr.manager, 'expenses', id);
        const dels = (['expenses', 'supervisorExpenses', 'licenseExpenses'] as const).flatMap((c) => { const r = rows[c].get(id); return r ? [{ collection: c, id, op: 'delete', baseRev: r.rev } as RecordChangeDto] : []; });
        if (reason) dels.push({ collection: 'auditLog', id: uid(), op: 'upsert', baseRev: 0, set: { action: 'إلغاء مصروف', details: `${e.type || ''} ${e.amount ?? ''} — السبب: ${reason}`, at: new Date().toISOString() } } as RecordChangeDto);
        return dels;
      },
      after: async (_qr, r) => { if (r.conflicts.length) throw conflict(); },
    });
    return { id, deleted: true };
  }

  /** إضافة / تعديل / حذف قسم: القايمة في expenseSections، والتعديل والحذف بيغيّروا قسم كل المصاريف اللي عليه (زي القديمة: كل الفئات) */
  async section(u: AuthUser, dto: ExpenseSectionDto) {
    this.assert(u, dto.op === 'delete' ? 'delete' : dto.op === 'add' ? 'add' : 'edit');
    const name = dto.name.trim(), to = String(dto.to || '').trim();
    await this.data.sync(u, { changes: [] }, {
      posted: { relabel: true },
      before: async (qr) => {
        const em = qr.manager;
        const [doc, { list, rows }] = await Promise.all([this.doc('expenseSections', em), this.all(null, em)]);
        const cur: string[] = Array.isArray(doc.data[dto.tab]) ? doc.data[dto.tab].map(String) : [];
        let next = cur; const records: RecordChangeDto[] = [];
        if (dto.op === 'add') { if (!name) throw bad('أدخل الاسم'); if (cur.includes(name)) throw bad('موجود'); next = [...cur, name]; }
        else {
          if (!cur.includes(name)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'القسم غير موجود' });
          if (dto.op === 'rename' && !to) throw bad('أدخل الاسم');
          next = dto.op === 'rename' ? cur.map((x) => (x === name ? to : x)) : cur.filter((x) => x !== name);
          const val = dto.op === 'rename' ? to : '';
          for (const e of list) if (e.section === name) records.push({ collection: 'expenses', id: e.id, op: 'upsert', baseRev: rows.expenses.get(e.id)?.rev ?? 0, set: e.virtual ? { ...e, virtual: undefined, section: val } : { section: val } } as RecordChangeDto);
        }
        return { records, docs: [{ key: 'expenseSections', baseRev: doc.rev, op: 'set', value: { ...doc.data, [dto.tab]: next } } as DocChangeDto] };
      },
      after: async (_qr, r) => { if (r.conflicts.length) throw conflict(); },
    });
    return { tab: dto.tab, ok: true };
  }
  /** «إدارة البنود»: إضافة، وحذف من القايمة (السجلات زي ما هي)، وتغيير اسم (بيغيّر مصاريف نفس الفئة) */
  async item(u: AuthUser, dto: ExpenseItemDto) {
    this.assert(u, 'edit');
    const label = dto.label.trim(), to = String(dto.to || '').trim();
    if (dto.op === 'rename' && !to) throw bad('أدخل الاسم');
    await this.data.sync(u, { changes: [] }, {
      posted: { relabel: true },
      before: async (qr) => {
        const em = qr.manager;
        const [pools, hidden, { list, rows }] = await Promise.all([this.doc('expenseItemPools', em), this.doc('expenseItemHidden', em), this.all(null, em)]);
        const docs: DocChangeDto[] = []; const records: RecordChangeDto[] = [];
        if (dto.op === 'rename') {
          if (label !== to) {
            const r = renameItem(pools.data, dto.kind, label, to, list);
            docs.push({ key: 'expenseItemPools', baseRev: pools.rev, op: 'set', value: { ...pools.data, [dto.kind]: r.pools } } as DocChangeDto);
            for (const c of r.changes) { const e = list.find((x) => x.id === c.id)!; records.push({ collection: 'expenses', id: c.id, op: 'upsert', baseRev: rows.expenses.get(c.id)?.rev ?? 0, set: c.virtual ? { ...e, virtual: undefined, ...c.set } : c.set } as RecordChangeDto); }
          } else { const r = addItem(pools.data, hidden.data, dto.kind, to); docs.push({ key: 'expenseItemPools', baseRev: pools.rev, op: 'set', value: { ...pools.data, [dto.kind]: r.pools } } as DocChangeDto, { key: 'expenseItemHidden', baseRev: hidden.rev, op: 'set', value: { ...hidden.data, [dto.kind]: r.hidden } } as DocChangeDto); }
        } else {
          const r = dto.op === 'add' ? addItem(pools.data, hidden.data, dto.kind, label) : removeItem(pools.data, hidden.data, dto.kind, label);
          docs.push({ key: 'expenseItemPools', baseRev: pools.rev, op: 'set', value: { ...pools.data, [dto.kind]: r.pools } } as DocChangeDto, { key: 'expenseItemHidden', baseRev: hidden.rev, op: 'set', value: { ...hidden.data, [dto.kind]: r.hidden } } as DocChangeDto);
        }
        return { records, docs };
      },
      after: async (_qr, r) => { if (r.conflicts.length) throw conflict(); },
    });
    const [{ list }, pools, hidden] = await Promise.all([this.all(null), this.doc('expenseItemPools'), this.doc('expenseItemHidden')]);
    return { kind: dto.kind, items: itemSuggestions(dto.kind, pools.data, hidden.data, list) };
  }
}

@ApiTags('v1 expenses')
@ApiBearerAuth()
@Controller('v1/expenses')
export class ExpensesController {
  constructor(private readonly svc: ExpensesService) {}
  @Get() @ApiOperation({ summary: 'المصاريف: لوحات الفئات، ولوحات أقسام الفئة، والجدول بالفلاتر والإجمالي (renderExpensesPage)' })
  list(@CurrentUser() u: AuthUser, @Query() q: ExpensesQuery) { return this.svc.list(u, q); }
  @Post('settings') @UseGuards(ExpenseLimitGuard) @ApiOperation({ summary: 'حدّ المرفق الإجباري للمصروفات' })
  settings(@CurrentUser() u: AuthUser, @Body() dto: ExpenseSettingsDto) { return this.svc.setSettings(u, dto); }
  @Post(':id/cancel') @ApiOperation({ summary: 'إلغاء مصروف غير مرحَّل بسبب إجباري (سلة)' })
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: CancelExpenseDto) { return this.svc.cancel(u, id, dto); }
  @Get('center') @UseGuards(ExpensesViewGuard) @ApiOperation({ summary: 'مركز المصروفات: كل الفئات في جدول واحد بالفلاتر والإجماليات وحالة الترحيل والمرفقات' })
  center(@CurrentUser() u: AuthUser, @Query() q: ExpensesCenterQuery) { return this.svc.center(u, q); }
  @Get('options') @ApiOperation({ summary: 'خيارات نافذة المصروف: الأشخاص/المعدات، والأقسام، والبنود المقترحة، والمشاريع' })
  options(@CurrentUser() u: AuthUser, @Query() q: ExpenseOptionsQuery) { return this.svc.options(u, q.kind); }
  @Post('sections') @ApiOperation({ summary: 'إضافة / تعديل / حذف قسم مصاريف (والمصاريف اللي عليه)' })
  section(@CurrentUser() u: AuthUser, @Body() dto: ExpenseSectionDto) { return this.svc.section(u, dto); }
  @Post('items') @ApiOperation({ summary: 'إدارة بنود المصاريف لكل فئة (إضافة، حذف من القايمة، تغيير اسم)' })
  item(@CurrentUser() u: AuthUser, @Body() dto: ExpenseItemDto) { return this.svc.item(u, dto); }
  @Get(':id') @ApiOperation({ summary: 'تفاصيل مصروف (بالبنود)' })
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.get(u, id); }
  @Post() @ApiOperation({ summary: 'إضافة مصروف (شخص أو معدة) بالبنود' })
  create(@CurrentUser() u: AuthUser, @Body() dto: SaveExpenseDto) { return this.svc.save(u, null, dto); }
  @Patch(':id') @ApiOperation({ summary: 'تعديل مصروف' })
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SaveExpenseDto) { return this.svc.save(u, id, dto); }
  @Delete(':id') @ApiOperation({ summary: 'حذف مصروف (ومعاه نسخه القديمة)' })
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.remove(u, id); }
}

@Module({ imports: [DataModule, DuesModule], controllers: [ExpensesController], providers: [ExpensesService] })
export class ExpensesModule {}
