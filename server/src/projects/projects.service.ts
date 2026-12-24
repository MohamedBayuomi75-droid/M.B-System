import { CustomFieldsService } from '../custom-fields/custom-fields.module';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { lockedCode } from '../common/code-lock';
import { randomBytes } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import type { RecordChangeDto } from '../data/data.dto';
import { DataService } from '../data/data.service';
import { canRead, canWrite, hiddenFields, inProjectScope, stripHidden } from '../data/policy';
import { cairoTodayIso } from '../parties/parties.service';
import {
  byNameAr, CLIENT_LISTS, filterProjects, lateSteps, firstStageLabel, HR_RENAME, Hr, J, LINK_SOURCES, linkAll, nextCode, normalizeProjectStatus, normName, onStatusChanged,
  MEMBER_STORES, projectCards, projectNotesIssues, projectStages, renameClientRefs, renameCustomerRefs, resourcesOnProject, current, workflowOf, normalizeWorkflow, stageBadge, stampMembership, toInt, unmatchedReport, WfCtx,
} from './project-rules';
import { applyPathAction, openSteps, pathView, responsibleOf } from './project-path';
import { NotificationsService } from '../notifications/notifications.service';
import { stepHint, StepSettings } from './step-defaults';
import { ListProjectsQuery, PathActionDto, SaveProjectDto, StepSettingsDto, UpdateProjectDto } from './projects.dto';
import { ProjectsRepository } from './projects.repository';

const COLL = 'projects';
/** المعاملة اللي DataService.sync بيدّيها للـ before/after (الـ Service مابيستوردش TypeORM — طبقة الوصول للبيانات هي اللي بتستخدم manager) */
type QueryRunner = Parameters<NonNullable<NonNullable<Parameters<DataService['sync']>[2]>['before']>>[0];
const s = (v: unknown) => (v == null ? '' : String(v));
interface Rec { id: string; data: J; rev: number }
const HR_COLLS = ['workers', 'equipment', 'drivers', 'employees', 'supervisors'];
const LINK_COLLS = [...new Set(LINK_SOURCES.map(([c]) => c))];
const CLIENT_COLLS = CLIENT_LISTS.map((k) => `clients.${k}`);

/**
 * المشروعات (7.4.4، DEC-0117) — طبقة الأعمال. القواعد كلها منقولة من الواجهة القديمة في project-rules.ts.
 *  - القايمة والفلاتر والكروت والموارد زي renderProjectsPage، ومن غير التكلفة (F-12، د-6).
 *  - الإضافة والتعديل بنفس تحقق نافذة المشروع، والكتابة كلها في **معاملة واحدة** عن طريق DataService.sync (نفس صلاحيات الواجهة القديمة:
 *    لو المستخدم مالوش يكتب في مجموعة من اللي بيتنشر فيها الاسم، مفيش حاجة بتتحفظ — زي حفظ الواجهة القديمة في وضع الويب).
 *  - تغيير الاسم بيتنشر زي القديم (د-2)، وتغيير المرحلة بيحرّك موضع المسار (د-1)، وحدث `project.saved` (من غير قيود).
 *  - الحذف ومسار المشروع التفاعلي وكشف المشروع في الواجهة القديمة (د-1، د-3، د-6).
 */
@Injectable()
export class ProjectsService {
  constructor(private readonly data: DataService, private readonly repo: ProjectsRepository, private readonly cf: CustomFieldsService, private readonly notifications: NotificationsService) {}

  private all(c: string, qr?: QueryRunner): Promise<Rec[]> { return this.repo.rows(c, qr?.manager); }
  private many(cs: string[], qr?: QueryRunner): Promise<Record<string, Rec[]>> {
    return Promise.all(cs.map((c) => this.all(c, qr))).then((xs) => Object.fromEntries(cs.map((c, i) => [c, xs[i]])));
  }
  private settingsWorkflow(qr?: QueryRunner): Promise<unknown> { return this.repo.settingsWorkflow(qr?.manager); }
  private ctx(u: AuthUser, settingsWorkflow: unknown, stepSettings: StepSettings = {}): WfCtx {
    return { settingsWorkflow, stepSettings, today: cairoTodayIso(), nowIso: new Date().toISOString(), userName: u.name || u.username || '', uid: () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}` };
  }
  private assert(u: AuthUser, action: 'view' | 'add' | 'edit') {
    const ok = action === 'view' ? canRead(u, COLL) : hasPagePermission(u.permissions, COLL, action);
    if (!ok) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: action === 'view' ? 'ليس لديك صلاحية على المشروعات' : action === 'add' ? '🔒 ماعندكش صلاحية إضافة مشروعات' : '🔒 ماعندكش صلاحية تعديل المشروعات' });
  }
  private visible(u: AuthUser, rows: Rec[]) { return rows.filter((r) => inProjectScope(u, COLL, { ...r.data, id: r.id })); }
  /** D-0023: قيمة العقد والميزانية لصاحب صفحة المشاريع أو التكاليف بس (FIELD_GUARDS). الاسم والكود والحالة للكل (قوايم الاختيار) */
  private money(u: AuthUser) { return hiddenFields(u, COLL); }
  private hr(x: Record<string, Rec[]>): Hr {
    const m = (c: string) => (x[c] ?? []).map((r) => ({ ...r.data, id: r.id }));
    return { workers: m('workers'), equipment: m('equipment'), drivers: m('drivers'), employees: m('employees'), supervisors: m('supervisors') };
  }

  async list(u: AuthUser, q: ListProjectsQuery) {
    this.assert(u, 'view');
    const [rows, x, wfRaw] = await Promise.all([this.all(COLL), this.many(HR_COLLS), this.settingsWorkflow()]);
    const c = this.ctx(u, wfRaw);
    const vis = this.visible(u, rows);
    const revs = new Map(vis.map((r) => [r.id, r.rev]));
    const hide = this.money(u);
    const all: J[] = vis.map((r) => stripHidden({ ...r.data, id: r.id } as J, hide));
    const d = this.hr(x);
    const list = filterProjects(all, q, d, c);
    // خيارات فلتر العميل جوه القسم: من مشاريع القسم (custOpts)
    const sec = q.status ? all.filter((p) => normalizeProjectStatus(p, c) === q.status) : all;
    const seen = new Set<string>();
    const custOpts: { value: string; label: string }[] = [];
    for (const p of sec) { const k = p.customerId || p.customerName || p.customer || ''; if (!k || seen.has(k)) continue; seen.add(k); custOpts.push({ value: k, label: p.customerName || p.customer || k }); }
    return {
      source: await this.repo.source(), stages: projectStages(c), cards: projectCards(all, q, list.length, c), customers: custOpts.sort((a, b) => a.label.localeCompare(b.label, 'ar')),
      rows: list.map((p) => {
        const r = resourcesOnProject(p.name, d);
        const stage = normalizeProjectStatus(p, c);
        return { ...p, rev: revs.get(p.id) ?? 0, stage, badge: stageBadge(stage), shownValue: hide.length ? null : toInt(p.value || p.budget),
          resources: { supervisors: r.supervisors.length, workers: r.workers.length, equipment: r.equipment.length }, issues: projectNotesIssues(p, c), lateSteps: lateSteps(p, c).length };
      }),
    };
  }

  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const [r, wfRaw] = await Promise.all([this.repo.findById(id), this.settingsWorkflow()]);
    // خارج النطاق = 404 (مانكشفش إن المشروع موجود)
    if (!r || !inProjectScope(u, COLL, { ...r.data, id: r.id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع غير موجود' });
    const c = this.ctx(u, wfRaw);
    const p = stripHidden({ ...r.data, id: r.id } as J, this.money(u));
    const events = await this.repo.events(id);
    return { ...p, rev: r.rev, stage: normalizeProjectStatus(p, c), events };
  }

  /** خيارات النافذة: العملاء (clCustomers)، والمشرفين (entityComboHtml 'supervisor')، والمراحل، والكود الجاي */
  async formOptions(u: AuthUser, editId?: string) {
    this.assert(u, 'view');
    const [rows, custs, sups, wfRaw] = await Promise.all([this.all(COLL), this.all('clients.customers'), this.all('supervisors'), this.settingsWorkflow()]);
    const c = this.ctx(u, wfRaw);
    const p = editId ? rows.find((r) => r.id === editId) : undefined;
    const stages = projectStages(c);
    const cur = p ? normalizeProjectStatus(p.data, c) : firstStageLabel(c);
    // مرحلة من مسار قديم/معدّل: ما نغيّرهاش بالغلط
    if (!stages.some((x) => x.value === cur)) stages.unshift({ value: cur, short: cur });
    return {
      stages, current: cur, nextCode: nextCode('PRJ-', rows.map((r) => r.data)),
      customers: custs.map((x) => ({ id: x.id, code: s(x.data.code), name: s(x.data.name) })),
      supervisors: byNameAr(sups.map((x) => ({ id: x.id, code: s(x.data.code), name: s(x.data.name) })), (e) => e.name || e.code || ''),
    };
  }

  /** نفس تحقق وحساب زرار الحفظ القديم (btnSavePr) — بيرجّع الـ payload */
  private payload(dto: SaveProjectDto, p: J | null, all: Rec[], custs: Rec[], c: WfCtx): J {
    const name = s(dto.name).trim();
    if (!name) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اسم المشروع مطلوب' });
    const hasCustomers = custs.length > 0;
    const cid = hasCustomers ? s(dto.customerId) : '';
    const cv = hasCustomers ? cid : s(dto.customerName).trim();
    if (!cv && (!p || p.customerId || p.customerName || p.customer)) throw new BadRequestException({ statusCode: 400, code: 'CUSTOMER_REQUIRED', message: 'حدد العميل أولاً — لا يمكن إضافة مشروع بدون عميل' });
    const cust = cid ? custs.find((x) => x.id === cid) : undefined;
    if (cid && !cust) throw new BadRequestException({ statusCode: 400, code: 'UNKNOWN_CUSTOMER', message: 'العميل غير موجود' });
    // clCustomerName للمختار، وإلا الخانة النصّية (فاضية لما القايمة موجودة)
    const custName = cust ? s(cust.data.name || cust.data.code || cid) : hasCustomers ? '' : cv;
    const value = toInt(dto.value);
    const budget = toInt(dto.budget);
    const pr = s(dto.progress);
    const status = s(dto.status) || firstStageLabel(c);
    const allowed = projectStages(c).map((x) => x.value);
    if (p) allowed.unshift(normalizeProjectStatus(p, c));
    if (!allowed.includes(status)) throw new BadRequestException({ statusCode: 400, code: 'BAD_STAGE', message: 'المرحلة غير موجودة في المسار' });
    const out: J = {
      attachments: (p && p.attachments) || [],
      code: (p ? lockedCode(p.code, dto.code) : null) ?? (s(dto.code).trim() || nextCode('PRJ-', all.map((r) => r.data))),
      name, customerId: hasCustomers ? cid : (p && p.customerId) || '', customerName: custName, customer: custName,
      contractNo: s(dto.contractNo).trim(), value, budget: budget || value, start: s(dto.start), end: s(dto.end),
      progress: pr === '' ? null : Math.min(100, Math.max(0, toInt(pr))), status, supervisorId: s(dto.supervisorId), assignedTo: s(dto.assignedTo).trim(), notes: s(dto.notes).trim(),
      extraFields: (dto.extraFields ?? []).map((x) => ({ label: s(x.label).trim(), value: s(x.value).trim() })).filter((x) => x.label),
    };
    const pid = p ? p.id : null;
    const dupName = all.find((x) => x.id !== pid && normName(x.data.name) === normName(name));
    if (dupName) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_NAME', message: `يوجد مشروع بنفس الاسم بالفعل (${s(dupName.data.code || dupName.data.name)})` });
    const dupCode = out.code && all.find((x) => x.id !== pid && x.data.code && s(x.data.code).trim() === s(out.code).trim());
    if (dupCode) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_CODE', message: `كود المشروع مستخدم بالفعل في: ${s(dupCode.data.name)}` });
    return out;
  }

  /** الفرق بين نسختين من سجل ← تغيير upsert بالحقول اللي اتغيّرت بس (المستوى الأول) */
  private diff(collection: string, r: Rec, after: J): RecordChangeDto | null {
    const set: J = {};
    for (const k of Object.keys(after)) if (k !== 'id' && JSON.stringify(after[k]) !== JSON.stringify(r.data[k])) set[k] = after[k];
    return Object.keys(set).length ? ({ collection, id: r.id, op: 'upsert', baseRev: r.rev, set } as RecordChangeDto) : null;
  }

  /**
   * التغييرات اللي بترجع من before بتتعامل في DataService كتغييرات نظام (من غير فحص صلاحيات) — فهنا بنفحصها بنفس قواعد /api/sync:
   * صلاحية الكتابة على كل مجموعة ونطاق المشروع. أي رفض = 403 ومفيش حاجة بتتحفظ (زي حفظ الواجهة القديمة في وضع الويب).
   */
  private authorize(u: AuthUser, changes: RecordChangeDto[], current: Map<string, J>) {
    const forbidden: { collection: string; id: string; reason: string }[] = [];
    for (const ch of changes) {
      const cur = current.get(`${ch.collection}\u0000${ch.id}`);
      if (!canWrite(u, ch.collection, cur ? 'edit' : 'add')) { forbidden.push({ collection: ch.collection, id: ch.id, reason: 'FORBIDDEN' }); continue; }
      if (!inProjectScope(u, ch.collection, { ...(cur ?? {}), ...(ch.set ?? {}), id: ch.id })) forbidden.push({ collection: ch.collection, id: ch.id, reason: 'OUT_OF_PROJECT_SCOPE' });
    }
    if (forbidden.length) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية لبعض التعديلات — مفيش حاجة اتحفظت', details: forbidden.slice(0, 50) });
  }

  async create(u: AuthUser, dto: SaveProjectDto) {
    this.assert(u, 'add');
    await this.cf.validate('projects', dto.extraFields ?? []);
    const id = `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;
    let saved: J = {};
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const [all, custs, sups, wfRaw] = await Promise.all([this.all(COLL, qr), this.all('clients.customers', qr), this.all('supervisors', qr), this.settingsWorkflow(qr)]);
        const c = this.ctx(u, wfRaw);
        saved = { ...this.payload(dto, null, all, custs, c), id };
        const changes: RecordChangeDto[] = [];
        const sup = saved.supervisorId ? sups.find((x) => x.id === saved.supervisorId) : undefined;
        if (sup) { const nx: J = { ...sup.data, project: saved.name }; stampMembership(sup.data, nx, c.today); const ch = this.diff('supervisors', sup, nx); if (ch) changes.push(ch); }
        changes.push({ collection: COLL, id, op: 'upsert', baseRev: 0, set: saved } as RecordChangeDto);
        this.authorize(u, changes, new Map(sups.map((x) => [`supervisors\u0000${x.id}`, x.data])));
        return changes;
      },
      after: async (qr, res) => {
        if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'تعذّر الحفظ — حدّث الصفحة', reason: res.conflicts[0].reason });
        await this.event(qr, u, id, 'created', saved, { renamed: 0, stageMoved: false });
      },
    });
    return this.get(u, id);
  }

  /** تعديل المشروع زي زرار الحفظ القديم: projLinkAll قبل وبعد، والمسار، ونشر الاسم على سجلات العميل والموارد، والمشرف */
  async update(u: AuthUser, id: string, dto: UpdateProjectDto) {
    this.assert(u, 'edit');
    if (dto.extraFields !== undefined) await this.cf.validate('projects', dto.extraFields);
    let saved: J = {}, renamed = 0, moved = false;
    await this.data.sync(u, { changes: [] }, {
      posted: { relabel: true }, // اسم المشروع بيتنشر على المستندات المرحّلة كمان: نفس المشروع ونفس مركز التكلفة
      before: async (qr) => {
        const [all, custs, wfRaw, links, clients] = await Promise.all([this.all(COLL, qr), this.all('clients.customers', qr), this.settingsWorkflow(qr), this.many(LINK_COLLS, qr), this.many(CLIENT_COLLS, qr)]);
        const cur = all.find((r) => r.id === id);
        if (!cur || !inProjectScope(u, COLL, { ...cur.data, id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع غير موجود' });
        if (cur.rev !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المشروع اتعدّل من مستخدم تاني — حدّث الصفحة' });
        const c = this.ctx(u, wfRaw);
        // نسخ قابلة للتعديل (القواعد بتعدّل في مكانها زي القديم)، ونقارن بعدين بالأصل
        const clone = (xs: Rec[]) => xs.map((r) => ({ ...JSON.parse(JSON.stringify(r.data)), id: r.id }));
        const projects = clone(all);
        const p = projects.find((x) => x.id === id) as J;
        const src: Record<string, J[]> = Object.fromEntries(LINK_COLLS.map((k) => [k, clone(links[k])]));
        const payload = this.payload(dto, { ...cur.data, id }, all, custs, c);
        const oldName = s(p.name);
        const oldStatus = normalizeProjectStatus(p, c);
        if (payload.supervisorId) { const sup = src.supervisors.find((x) => x.id === payload.supervisorId); if (sup) sup.project = payload.name; }
        linkAll(projects, src);
        Object.assign(p, payload);
        linkAll(projects, src);
        if (oldStatus !== payload.status) moved = onStatusChanged(p, payload.status, c);
        const custClone = clone(custs);
        const cl: Record<string, J[]> = Object.fromEntries(CLIENT_LISTS.map((k) => [k, clone(clients[`clients.${k}`])]));
        if (oldName && oldName !== payload.name) {
          renameCustomerRefs(p, oldName, payload.name, custClone);
          renameClientRefs(p, oldName, payload.name, cl, new Map(custs.map((x) => [x.id, { ...x.data, id: x.id }])));
          for (const k of HR_RENAME) for (const r of src[k]) if (s(r.project).trim() === oldName) r.project = payload.name;
        }
        saved = p;
        const changes: RecordChangeDto[] = [];
        const push = (coll: string, orig: Rec[], now: J[]) => { orig.forEach((r, i) => { const ch = this.diff(coll, r, now[i]); if (ch) changes.push(ch); }); };
        push(COLL, all, projects);
        // تاريخ الانضمام للمشروع بيتختم مع الحفظ زي القديم (stampProjectMembership)
        for (const k of MEMBER_STORES) links[k].forEach((r, i) => stampMembership(r.data, src[k][i], c.today));
        for (const k of LINK_COLLS) push(k, links[k], src[k]);
        push('clients.customers', custs, custClone);
        for (const k of CLIENT_LISTS) push(`clients.${k}`, clients[`clients.${k}`], cl[k]);
        renamed = changes.filter((ch) => ch.collection !== COLL).length;
        const current = new Map<string, J>();
        const idx = (coll: string, xs: Rec[]) => xs.forEach((r) => current.set(`${coll}\u0000${r.id}`, r.data));
        idx(COLL, all); idx('clients.customers', custs);
        for (const k of LINK_COLLS) idx(k, links[k]);
        for (const k of CLIENT_LISTS) idx(`clients.${k}`, clients[`clients.${k}`]);
        this.authorize(u, changes, current);
        return changes;
      },
      after: async (qr, res) => {
        const own = res.applied.find((a) => a.collection === COLL && a.id === id);
        if (res.conflicts.length || (own && own.overwrote?.length)) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المشروع أو سجل مربوط بيه اتعدّل من مستخدم تاني — حدّث الصفحة' });
        await this.event(qr, u, id, 'updated', saved, { renamed, stageMoved: moved });
      },
    });
    return { ...(await this.get(u, id)), propagated: renamed, stageMoved: moved };
  }

  /** مسار المشروع: الخطوات وحالتها والمناقصة (قراءة) */
  async stepSettings(u: AuthUser) {
    if (!hasPagePermission(u.permissions, COLL, 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية على المشروعات' });
    const [wfRaw, cur] = await Promise.all([this.settingsWorkflow(), this.repo.stepSettings()]);
    const stages = normalizeWorkflow(wfRaw).map((st) => ({ key: st.key, label: st.label, steps: st.steps.map((sp) => ({ key: sp.key, label: sp.label, docName: stepHint(sp).docName, days: cur.steps[sp.key]?.days ?? 0, responsible: cur.steps[sp.key]?.responsible ?? '' })) }));
    return { rev: cur.rev, stages, ...(await this.pickers(u)) };
  }

  /** بيستبدل الخطوات المبعوتة بس؛ خطوة من غير مدة ولا مسؤول بتتشال من الإعدادات */
  async saveStepSettings(u: AuthUser, dto: StepSettingsDto) {
    const cur = await this.repo.stepSettings();
    const stale = () => new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الإعدادات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
    if (dto.rev !== cur.rev) throw stale();
    const next: StepSettings = { ...cur.steps };
    for (const x of dto.steps) {
      const v = { ...(x.days ? { days: x.days } : {}), ...(x.responsible?.trim() ? { responsible: x.responsible.trim() } : {}) };
      if (Object.keys(v).length) next[x.key] = v; else delete next[x.key];
    }
    const res = await this.data.sync(u, { changes: [], docs: [{ key: 'clients.settings', baseRev: cur.rev, op: 'patch', set: { stepSettings: next } }] }, { trusted: true });
    if (res.conflicts.length) throw stale();
    return this.stepSettings(u);
  }

  /** اتبعتت للاعتماد → المديرين. اتعتمدت أو رجعت → اللي رفعها */
  private async tellReview(u: AuthUser, id: string, p: J, k: string, was: string, c: WfCtx, wasSkip = false) {
    const m = ((p.stepMeta ?? {})[k] ?? {}) as J;
    const label = workflowOf(p, c).flatMap((st) => st.steps).find((sp) => sp.key === k)?.label ?? k;
    let to: { id: string }[] = [], title = '';
    if (m.status === 'review' && was !== 'review') { to = await this.repo.managers(); title = m.pendingSkip ? `تخطي مستني اعتمادك: ${label}` : `مستند مستني اعتمادك: ${label}`; }
    else if (was === 'review' && m.status !== 'review') {
      to = await this.repo.activeUsersNamed(s(m.submittedBy));
      const skip = wasSkip || m.status === 'skipped', what = skip ? 'تخطي' : 'مستند';
      title = m.status === 'done' || m.status === 'skipped' ? `اتعتمد ${what}: ${label}` : m.returnReason ? `رجّع المدير ${what}: ${label}` : '';
    }
    if (!title) return;
    await this.notifications.notify(to.filter((x) => x.id !== u.id).map((x) => ({ userId: x.id, kind: 'task', title, body: `${s(p.name) || s(p.code)}${m.returnReason ? ` — ${m.returnReason}` : ''}`, entity: COLL, entityId: id })));
  }

  /** إشعار المسؤول لما الدور يوصله أو يتعيّن على خطوة (مش لنفسه) */
  private async tellResponsible(u: AuthUser, id: string, p: J, keys: string[], before: Map<string, string>, c: WfCtx) {
    const cur = current(p, c).stepKey, steps = workflowOf(p, c).flatMap((st) => st.steps);
    for (const k of new Set([cur, ...keys])) {
      const who = k ? responsibleOf(p, c, k, cur).trim() : '';
      const done = ['done', 'skipped'].includes(s((p.stepMeta ?? {})[k]?.status));
      if (!who || done || before.get(k) === `${who}|${k === cur}`) continue;
      const due = s((p.stepMeta ?? {})[k]?.dueDate);
      const to = (await this.repo.activeUsersNamed(who)).filter((x) => x.id !== u.id);
      await this.notifications.notify(to.map((x) => ({ userId: x.id, kind: 'task', title: `خطوة مسار عليك: ${steps.find((sp) => sp.key === k)?.label ?? k}`, body: `${s(p.name) || s(p.code)}${due ? ` — الميعاد ${due}` : ''}`, entity: COLL, entityId: id })));
    }
  }

  async path(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const [r, wfRaw] = await Promise.all([this.repo.findById(id), this.settingsWorkflow()]);
    if (!r || !inProjectScope(u, COLL, { ...r.data, id: r.id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع غير موجود' });
    const p = JSON.parse(JSON.stringify({ ...r.data, id: r.id })) as J;
    const [files, set, docs] = await Promise.all([this.repo.stepFileCounts(id), this.repo.stepSettings(), this.repo.stepDocuments(id)]);
    const view = pathView(p, { ...this.ctx(u, wfRaw, set.steps), attached: Object.keys(files) });
    const labels = new Map(view.stages.flatMap((st) => st.steps.map((x) => [x.key, x.label])));
    const documents = docs.map((x) => ({ ...x, stepLabel: labels.get(x.stepKey) ?? x.stepKey }));
    const stages = view.stages.map((st) => ({ ...st, steps: st.steps.map((x) => ({ ...x, files: (files[x.key] ?? 0) + x.legacyFiles.length })) }));
    // قائمة المسؤولين (بالقسم) لمن يقدر يعدّل المشروع ويقرا الموظفين — من غير أي بيانات تانية عنهم
    return { id, rev: r.rev, ...view, stages, documents, canSetSteps: !!u.permissions.manageUsers, canApprove: !!u.permissions.manageUsers, ...(await this.pickers(u)) };
  }

  /** خطوات المسار المعيّنة لحد — بصلاحية عرض المشاريع ونطاقها */
  async pathTasks(u: AuthUser) {
    if (!hasPagePermission(u.permissions, COLL, 'view')) return [];
    const [rows, wfRaw, set] = await Promise.all([this.all(COLL), this.settingsWorkflow(), this.repo.stepSettings()]);
    const c = this.ctx(u, wfRaw, set.steps);
    return rows.map((r): J => ({ ...r.data, id: r.id })).filter((p) => inProjectScope(u, COLL, p))
      .flatMap((p) => openSteps(p, c).map((x) => ({ ...x, projectId: String(p.id), code: String(p.code || ''), project: String(p.name || p.code || p.id) })));
  }

  private async pickers(u: AuthUser) {
    if (!hasPagePermission(u.permissions, COLL, 'edit') || !canRead(u, 'employees')) return { departments: [], employees: [] };
    const [emps, deps] = await Promise.all([this.all('employees'), this.all('departments')]);
    const employees = emps.filter((e) => inProjectScope(u, 'employees', { ...e.data, id: e.id }))
      .map((e) => ({ name: String(e.data.name ?? '').trim(), departmentId: String(e.data.departmentId || e.data.categoryId || '') }))
      .filter((e) => e.name).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const used = new Set(employees.map((e) => e.departmentId));
    const departments = deps.filter((d) => used.has(d.id)).map((d) => ({ id: d.id, name: String(d.data.name ?? '') })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    return { departments, employees };
  }

  /** إجراء على المسار (project-workflow.js): معاملة واحدة، rev إلزامي، وصلاحية تعديل المشروعات. الرفض بيرجّع 400 ومفيش حاجة بتتحفظ */
  async pathAction(u: AuthUser, id: string, dto: PathActionDto) {
    this.assert(u, 'edit');
    if ((dto.action === 'approve' || dto.action === 'returnDoc') && !u.permissions.manageUsers) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'اعتماد المستندات للمدير بس' });
    const set = (await this.repo.stepSettings()).steps;
    const before = new Map<string, string>();
    let after: { p: J; c: WfCtx } | null = null;
    let target = '', was = '', wasSkip = false;
    const batch: { who: string; title: string }[] = [];
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const [all, wfRaw] = await Promise.all([this.all(COLL, qr), this.settingsWorkflow(qr)]);
        const cur = all.find((r) => r.id === id);
        if (!cur || !inProjectScope(u, COLL, { ...cur.data, id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع غير موجود' });
        if (cur.rev !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المشروع اتعدّل من مستخدم تاني — حدّث الصفحة' });
        const p = JSON.parse(JSON.stringify({ ...cur.data, id })) as J;
        const attached = Object.keys(await this.repo.stepFileCounts(id, qr.manager));
        const c = { ...this.ctx(u, wfRaw, set), attached, canApprove: !!u.permissions.manageUsers };
        const at = current(p, c).stepKey;
        if (dto.action === 'approve' && !dto.stepKey && dto.stageKey) {
          const labels = new Map(workflowOf(p, c).flatMap((st) => st.steps.map((sp) => [sp.key, sp.label] as const)));
          for (const sp of workflowOf(p, c).find((x) => x.key === dto.stageKey)?.steps ?? []) {
            const m = (p.stepMeta ?? {})[sp.key] ?? {};
            if (m.status === 'review') batch.push({ who: s(m.submittedBy), title: `اتعتمد ${m.pendingSkip ? 'تخطي' : 'مستند'}: ${labels.get(sp.key)}` });
          }
        }
        target = dto.stepKey || at;
        was = s((p.stepMeta ?? {})[target]?.status);
        wasSkip = !!(p.stepMeta ?? {})[target]?.pendingSkip;
        for (const k of [at, dto.stepKey ?? '']) if (k) before.set(k, `${responsibleOf(p, c, k, at).trim()}|${k === at}`);
        const res = applyPathAction(p, dto, c);
        if (!res.ok) throw new BadRequestException({ statusCode: 400, code: res.code, message: res.msg, ...(res.extra ?? {}) });
        const ch = this.diff(COLL, cur, p);
        const changes = ch ? [ch] : [];
        this.authorize(u, changes, new Map([[`${COLL}\u0000${id}`, cur.data]]));
        after = changes.length ? { p, c } : null;
        return changes;
      },
      after: async (_qr, res) => {
        if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'تعذّر الحفظ — حدّث الصفحة', reason: res.conflicts[0].reason });
      },
    });
    const done = after as { p: J; c: WfCtx } | null;
    if (done) {
      await this.tellResponsible(u, id, done.p, dto.stepKey ? [dto.stepKey] : [], before, done.c);
      if (batch.length) {
        for (const b of batch) await this.notifications.notify((await this.repo.activeUsersNamed(b.who)).filter((x) => x.id !== u.id).map((x) => ({ userId: x.id, kind: 'task', title: b.title, body: s(done.p.name) || s(done.p.code), entity: COLL, entityId: id })));
      } else await this.tellReview(u, id, done.p, target, was, done.c, wasSkip);
    }
    return this.path(u, id);
  }

  /** حدث project.saved (DEC-0104: صندوق integration_events، مرة واحدة لكل حفظ). مفيش قيود محاسبية */
  private async event(qr: QueryRunner, u: AuthUser, id: string, kind: 'created' | 'updated', p: J, extra: J) {
    const payload = { kind, id, code: s(p.code), name: s(p.name), status: s(p.status), customerId: s(p.customerId), value: Money.fromNumberUnsafe(Number(p.value) || 0).toFixed(), budget: Money.fromNumberUnsafe(Number(p.budget) || 0).toFixed(), ...extra };
    await this.repo.addSavedEvent(qr.manager, id, payload, u.id);
  }

  /** الأسماء المكتوبة في سجلات ومالهاش مشروع (projUnmatchedReport، د-5): أعداد لكل مجموعة + الأسماء (للأدمن بس) */
  async unmatched() {
    const [rows, links] = await Promise.all([this.all(COLL), this.many(LINK_COLLS)]);
    const src = Object.fromEntries(LINK_COLLS.map((k) => [k, links[k].map((r) => ({ ...r.data, id: r.id }))]));
    const rep = unmatchedReport(rows.map((r) => ({ ...r.data, id: r.id })), src);
    return { projects: rows.length, distinctNames: Object.keys(rep.names).length, records: Object.values(rep.names).reduce((a, b) => a + b, 0), byCollection: rep.byCollection, names: rep.names };
  }

  /**
   * خطة ترحيل المشروعات (المرحلة 5، B-34/B-28) — **قراءة بس، مفيش أي كتابة**. بقت مكمّلة لـ `cutover projects dry-run`:
   * فروق تقريب الميزانية لو اتقرّبت لست خانات (للعلم — النقل نفسه بالقيمة القديمة بالظبط، DEC-0107)، والتعارضات، والربط بالاسم.
   */
  async migrationPlan() {
    const rows = await this.repo.legacyProjects();
    const items = rows.map((r) => {
      const d = r.data;
      const name = String(d.name ?? '').trim();
      const b = d.budget;
      let original: string | null = null, migrated: string | null = null, invalidBudget = false;
      if (typeof b === 'number' && Number.isFinite(b)) { original = Money.fromNumberUnsafe(b).toString(); migrated = Money.fromNumberUnsafe(b).round().toFixed(); }
      else if (typeof b === 'string' && b.trim()) { try { original = Money.of(b.replace(/,/g, '')).toString(); migrated = Money.of(original).round().toFixed(); } catch { invalidBudget = true; original = b; } }
      const negative = migrated != null && Money.of(migrated).isNegative();
      return { id: r.id, name, code: d.code == null || d.code === '' ? null : String(d.code), budget: { original, migrated, diff: original != null && migrated != null ? Money.of(migrated).minus(original).toString() : null, invalid: invalidBudget, negative } };
    });
    const dup = (key: (x: (typeof items)[number]) => string | null) => {
      const m = new Map<string, string[]>();
      for (const it of items) { const k = key(it); if (k) m.set(k, [...(m.get(k) ?? []), it.id]); }
      return [...m.entries()].filter(([, ids]) => ids.length > 1).map(([value, ids]) => ({ value, ids }));
    };
    const names = new Set(items.map((i) => i.name));
    const links = await this.repo.nameLinks();
    const blockers = { emptyName: items.filter((i) => !i.name).map((i) => i.id), duplicateNames: dup((i) => i.name || null), duplicateCodes: dup((i) => (i.code ? i.code.toLowerCase() : null)), invalidBudget: items.filter((i) => i.budget.invalid).map((i) => i.id), negativeBudget: items.filter((i) => i.budget.negative).map((i) => i.id) };
    return {
      dryRun: true, executed: false, relationalRowsNow: await this.repo.relationalCount(),
      projects: { count: items.length, roundingChanges: items.filter((i) => i.budget.diff && i.budget.diff !== '0').map((i) => ({ id: i.id, ...i.budget })), items },
      blockers, ready: Object.values(blockers).every((x) => x.length === 0),
      nameLinks: {
        byCollection: Object.values(links.reduce((acc: Record<string, { collection: string; records: number; nameOnly: number; matched: number; unmatchedNames: string[] }>, l) => {
          const a = (acc[l.collection] ??= { collection: l.collection, records: 0, nameOnly: 0, matched: 0, unmatchedNames: [] });
          a.records += l.records; a.nameOnly += l.records - l.with_id;
          if (names.has(l.name)) a.matched += l.records; else a.unmatchedNames.push(l.name);
          return acc;
        }, {})),
      },
    };
  }
}
