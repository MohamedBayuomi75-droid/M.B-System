import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { ChequesService } from '../cheques/cheques.service';
import { hasPagePermission } from '../authz/effective-permissions';
import { DataService } from '../data/data.service';
import { ClientGuaranteesService } from '../client-guarantees/client-guarantees.service';
import { ReceivedGuaranteesService } from '../client-guarantees/received-guarantees.service';
import { EquipmentService } from '../equipment/equipment.service';
import { canBrowseDocuments } from '../files/documents.guard';
import { DocumentsService } from '../files/documents.service';
import { expiryText } from '../files/expiry';
import { FieldItemsService } from '../field-items/field-items.service';
import { PeopleService } from '../people/people.service';
import { expiryState } from '../workers/worker-rules';
import { THRESHOLD_DEFAULTS, THRESHOLD_KEYS, Thresholds, thresholdsOf } from './kpi-catalog';
import type { AlertsQuery, ThresholdsDto } from './kpis.dto';
import { KpisRepository } from './kpis.repository';
import { cairoDay, KpisService } from './kpis.service';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const soft = async <T>(f: () => Promise<T>): Promise<T | null> => { try { return await f(); } catch (e) { if (e instanceof ForbiddenException) return null; throw e; } };
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

/** القواعد بالترتيب اللي بتظهر بيه (د-9) + الأصناف تحت الحد الأدنى (زي مركز التنبيهات في البرنامج القديم) */
export const ALERT_RULES = [
  { id: 'budget', label: 'الميزانية', icon: '💰' },
  { id: 'supplier-age', label: 'مستحقات موردين قديمة', icon: '🧾' },
  { id: 'approval', label: 'اعتمادات متأخرة', icon: '⏳' },
  { id: 'project-steps', label: 'خطوات مشاريع متأخرة', icon: '⏰' },
  { id: 'field-item', label: 'بنود سلامة / جودة متأخرة', icon: '🦺' },
  { id: 'person-doc', label: 'مستندات أشخاص منتهية / قربت', icon: '🪪' },
  { id: 'equip-doc', label: 'رخص معدات منتهية / قربت', icon: '🚜' },
  { id: 'document', label: 'مستندات منتهية / قربت', icon: '📁' },
  { id: 'stock-min', label: 'أصناف تحت الحد الأدنى', icon: '📦' },
  { id: 'cheque-due', label: 'شيكات استحقت / قربت', icon: '🧾' },
  { id: 'invoice-due', label: 'فواتير موردين متأخرة', icon: '📅' },
  { id: 'guarantee', label: 'خطابات ضمان انتهت / قربت', icon: '🏦' },
] as const;
type RuleId = (typeof ALERT_RULES)[number]['id'];
export interface Alert {
  key: string; rule: RuleId; level: 'danger' | 'warn'; title: string; subject: string; detail: string; date: string; value: number | null;
  link: { path: string; query: Record<string, string> };
}
const DOC_FIELDS: [string, string][] = [['idCardExpiry', 'البطاقة'], ['licenseExpiry', 'الرخصة'], ['vehicleLicenseExpiry', 'رخصة العربية'], ['insuranceExpiry', 'التأمين']];
const PEOPLE: [string, string, 'supervisor' | 'driver' | 'employee' | null][] = [['workers', 'عامل', null], ['supervisors', 'مشرف', 'supervisor'], ['drivers', 'سواق', 'driver'], ['employees', 'موظف', 'employee']];

/**
 * 11.7 (DEC-0150 د-9): مركز التنبيهات — كل قاعدة بتقرا من خدمة مصدرها (بنفس صلاحية شاشتها ونطاق المشاريع)، والحدود من الإعدادات.
 * اللي مالكش صلاحية على مصدره مابيطلعلكش، والقاعدة بتظهر «مش متاحة». كل تنبيه معاه لينك بيفتح المستند نفسه.
 */
@Injectable()
export class AlertsService {
  constructor(
    private readonly repo: KpisRepository,
    private readonly kpis: KpisService,
    private readonly fieldItems: FieldItemsService,
    private readonly people: PeopleService,
    private readonly data: DataService,
    private readonly equipment: EquipmentService,
    private readonly cheques: ChequesService,
    private readonly documents: DocumentsService,
    private readonly guarantees: ClientGuaranteesService,
    private readonly received: ReceivedGuaranteesService,
  ) {}

  /** 11.8: الطلب جزء من تحميل اللوحة (x-load-id) — المشاركة مع المؤشرات جوه التحميل ده */
  bindLoad(u: AuthUser, loadId?: string) { this.kpis.bindLoad(u, loadId); }
  /** مين يعدّل الحدود: المدير، أو المدير المالي، أو اللي معاه إدارة المستخدمين */
  canEdit(u: AuthUser) { return u.role === 'admin' || u.role === 'financeManager' || !!u.permissions.manageUsers; }

  async list(u: AuthUser, q: AlertsQuery) {
    const [{ asOf, today }, th] = await Promise.all([this.repo.clock(), this.kpis.thresholds()]);
    let pr: ReturnType<KpisService['projectsReport']> | null = null; // تقرير المشاريع مرة واحدة (الميزانية والخطوات)
    const projects = () => (pr ??= this.kpis.projectsReport(u, {}));
    const res = await Promise.all(ALERT_RULES.map((r) => this.rule(r.id, u, th, today, projects)));
    const all: Alert[] = res.flatMap((x) => x ?? []);
    const order = new Map(ALERT_RULES.map((r, i) => [r.id, i]));
    all.sort((a, b) => (a.level === b.level ? 0 : a.level === 'danger' ? -1 : 1) || order.get(a.rule)! - order.get(b.rule)! || a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
    const rows = all.filter((a) => (!q.rule || a.rule === q.rule) && (!q.level || a.level === q.level));
    return {
      asOf, today, thresholds: th, canEditThresholds: this.canEdit(u), filter: { rule: q.rule || '', level: q.level || '' },
      rules: ALERT_RULES.map((r, i) => ({ ...r, available: res[i] !== null, count: (res[i] ?? []).length, danger: (res[i] ?? []).filter((a) => a.level === 'danger').length })),
      totals: { total: all.length, danger: all.filter((a) => a.level === 'danger').length, warn: all.filter((a) => a.level === 'warn').length, shown: rows.length },
      rows,
    };
  }

  async getThresholds(u: AuthUser) { this.assertEdit(u); return { thresholds: await this.kpis.thresholds(), limits: THRESHOLD_KEYS, defaults: THRESHOLD_DEFAULTS }; }
  async periods() { const t = await this.kpis.thresholds(); return { docSoonDays: t.docSoonDays, archiveSoonDays: t.archiveSoonDays, archiveLaterDays: t.archiveLaterDays, guaranteeSoonDays: t.guaranteeSoonDays, chequeSoonDays: t.chequeSoonDays, invoiceDueDays: t.invoiceDueDays }; }
  assertEdit(u: AuthUser) { if (!this.canEdit(u)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 تعديل حدود التنبيهات للمدير أو المدير المالي' }); }
  /** حفظ الحدود في مستند الإعدادات (بيتسجل في سجل التدقيق كتعديل على «الإعدادات») */
  async saveThresholds(u: AuthUser, dto: ThresholdsDto) {
    this.assertEdit(u);
    const now = { ...(await this.kpis.thresholds()), ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) } as Thresholds;
    if (now.archiveLaterDays < now.archiveSoonDays) throw new BadRequestException({ statusCode: 400, code: 'ALERT_PERIODS_ORDER', message: 'التنبيه المبكر للأرشيف لازم يساوي مدة القريب أو يزيد عنها' });
    const set: Record<string, number> = {};
    for (const [k, d] of Object.entries(THRESHOLD_KEYS) as [keyof Thresholds, (typeof THRESHOLD_KEYS)[keyof Thresholds]][]) if (dto[k] !== undefined) set[d.key] = dto[k]!;
    const { rev } = await this.repo.settings();
    if (Object.keys(set).length) await this.data.sync(u, { docs: [{ key: 'settings', baseRev: rev, op: 'patch', set }] }, { trusted: true });
    return { thresholds: thresholdsOf((await this.repo.settings()).data) };
  }

  private async rule(id: RuleId, u: AuthUser, th: Thresholds, today: string, projects: () => ReturnType<KpisService['projectsReport']>): Promise<Alert[] | null> {
    switch (id) {
      case 'budget': {
        const r = await soft(projects);
        if (!r || !r.can.costs) return null; // الميزانية بصلاحية تكلفة المشاريع
        return r.rows.filter((p) => p.budgetState === 'warn' || p.budgetState === 'over').map((p): Alert => ({
          key: `budget:${p.id}`, rule: 'budget', level: p.budgetState === 'over' ? 'danger' : 'warn', title: p.budgetState === 'over' ? 'تجاوز الميزانية' : `وصل ${th.budgetWarnPct}% من الميزانية`,
          subject: p.name || p.code, detail: `التكلفة ${p.costTotal} من ${p.budget} (${p.budgetUse}%)`, date: '', value: p.budgetUse, link: { path: '/projects', query: { open: p.id } },
        }));
      }
      case 'supplier-age': return soft(async () => {
        const rows = ((await this.kpis.openInvoices(u)).rows as J[]).filter((r) => Number(r.remaining) > 0);
        return rows.map((r) => ({ r, age: days(String(r.date).slice(0, 10), today) })).filter((x) => x.age > th.supplierAgeDays).map(({ r, age }): Alert => ({
          key: `supplier-age:${r.id}`, rule: 'supplier-age', level: 'danger', title: `فاتورة مورد عدّى عليها أكتر من ${th.supplierAgeDays} يوم`,
          subject: `${r.supplierName || r.supplierId || ''} — فاتورة ${r.invoiceNo || r.internalNo || r.id}`, detail: `المتبقي ${Number(r.remaining).toFixed(2)} · عمرها ${age} يوم`, date: String(r.date).slice(0, 10), value: age,
          link: { path: '/supplier-invoices', query: { open: r.id } },
        }));
      });
      case 'approval': return soft(async () => {
        const rows = (await this.kpis.inbox(u)) as J[];
        return rows.map((r) => ({ r, d: r.submittedAt ? cairoDay(r.submittedAt) : '' })).filter((x) => x.d && days(x.d, today) > th.approvalDays).map(({ r, d }): Alert => ({
          key: `approval:${r.id}`, rule: 'approval', level: 'warn', title: `طلب اعتماد مستني أكتر من ${th.approvalDays} أيام`,
          subject: `${r.documentName || r.documentType} — ${r.documentId}`, detail: `مستني من ${days(d, today)} يوم`, date: d, value: days(d, today), link: { path: '/approvals', query: { open: r.id } },
        }));
      });
      case 'project-steps': return soft(async () => {
        const r = await projects();
        return r.rows.filter((p) => p.lateSteps > 0).map((p): Alert => ({
          key: `project-steps:${p.id}`, rule: 'project-steps', level: 'danger', title: 'خطوات مشروع فات ميعادها', subject: p.name || p.code, detail: `${p.lateSteps} خطوة متأخرة`, date: '', value: p.lateSteps,
          link: { path: '/projects', query: { open: p.id } },
        }));
      });
      case 'field-item': return soft(async () => {
        const r = await this.fieldItems.list(u, { overdue: '1' } as never);
        return (r.rows as J[]).map((x): Alert => ({
          key: `field-item:${x.id}`, rule: 'field-item', level: x.priority === 'high' || x.priority === 'critical' ? 'danger' : 'warn', title: `${x.kindLabel || 'بند'} متأخر`,
          subject: `${x.number} — ${x.title}`, detail: `${x.project || ''}${x.project ? ' · ' : ''}الميعاد ${String(x.dueDate || '').slice(0, 10)}${x.owner ? ' · ' + x.owner : ''}`, date: String(x.dueDate || '').slice(0, 10), value: null,
          link: { path: '/field-items', query: { open: x.id } },
        }));
      });
      case 'person-doc': return (async () => {
        const lists = await Promise.all(PEOPLE.map(([, , kind]) => soft(async () => (kind ? await this.people.list(kind, u, {} as never) : await this.kpis.workersList(u)).rows as J[])));
        if (lists.every((x) => x === null)) return null;
        const out: Alert[] = [];
        PEOPLE.forEach(([path, label], i) => {
          for (const p of lists[i] ?? []) {
            if (p.statusTone === 'err') continue; // المستقيل / الموقوف
            for (const [f, flabel] of DOC_FIELDS) {
              const st = expiryState(p[f], today, th.docSoonDays);
              if (st !== 'expired' && st !== 'soon') continue;
              const d = String(p[f]).slice(0, 10), n = days(today, d);
              out.push({ key: `person-doc:${path}:${p.id}:${f}`, rule: 'person-doc', level: st === 'expired' ? 'danger' : 'warn', title: st === 'expired' ? `${flabel} منتهية` : `${flabel} قربت تنتهي`,
                subject: `${label}: ${p.name || p.code || p.id}`, detail: st === 'expired' ? `انتهت من ${-n} يوم (${d})` : `باقي ${n} يوم (${d})`, date: d, value: n, link: { path: `/${path}`, query: { open: p.id } } });
            }
          }
        });
        return out;
      })();
      case 'equip-doc': return soft(async () => {
        const rows = (await this.equipment.list(u, {} as never)).rows as J[];
        return rows.flatMap((e): Alert[] => {
          const d = String(e.vehicleExpiry || '').slice(0, 10), st = expiryState(d, today, th.docSoonDays);
          if (st !== 'expired' && st !== 'soon') return [];
          const n = days(today, d);
          return [{ key: `equip-doc:${e.id}`, rule: 'equip-doc', level: st === 'expired' ? 'danger' : 'warn', title: st === 'expired' ? 'رخصة معدة منتهية' : 'رخصة معدة قربت تنتهي',
            subject: `${e.code ? e.code + ' — ' : ''}${e.name || e.id}`, detail: st === 'expired' ? `انتهت من ${-n} يوم (${d})` : `باقي ${n} يوم (${d})`, date: d, value: n, link: { path: '/equipment', query: { open: e.id } } }];
        });
      });
      // السجل المركزي بيرجّع اللي المستخدم يقدر يفتحه بس، فمفيش تنبيه عن مستند مش مسموح بيه
      case 'document': return !canBrowseDocuments(u) ? null : (await this.documents.expiring(u, today)).map((x): Alert => ({
        key: `document:${x.prefix}:${x.root}`, rule: 'document', level: x.state === 'expired' ? 'danger' : 'warn', title: x.state === 'expired' ? 'مستند منتهي' : `مستند ينتهي خلال ${x.state === 'soon' ? th.archiveSoonDays : th.archiveLaterDays} يوم`,
        subject: `${x.title} — ${x.owner || x.source}`, detail: `${x.docNo ?? ''} · ${expiryText(x.daysLeft)}`, date: x.expiryDate, value: x.daysLeft,
        link: { path: '/section/archive', query: { view: 'expiry', q: x.docNo ?? x.title } },
      }));
      case 'cheque-due': return soft(async () => {
        if (!(u.permissions.manageUsers || hasPagePermission(u.permissions, 'gl.treasury', 'view'))) throw new ForbiddenException();
        const soon = new Date(Date.parse(today + 'T00:00:00Z') + th.chequeSoonDays * 86400000).toISOString().slice(0, 10);
        const out: Alert[] = [];
        for (const dir of ['in', 'out'] as const) {
          for (const r of (await this.cheques.pending(dir)).rows) {
            const due = String(r.due || '');
            if (!due || due > soon) continue;
            const late = due < today;
            out.push({ key: `cheque-due:${r.sourceType}:${r.sourceId}`, rule: 'cheque-due', level: late ? 'danger' : 'warn', title: `${dir === 'in' ? 'شيك وارد' : 'شيك صادر'} ${late ? 'استحق ولسه' : `يستحق خلال ${th.chequeSoonDays} يوم`}`,
              subject: `${r.partyName || ''} — شيك ${r.ref || r.code || ''}${r.bank ? ' (' + r.bank + ')' : ''}`, detail: `المبلغ ${Number(r.amount).toFixed(2)} · الاستحقاق ${due}`, date: due, value: Number(r.amount),
              link: { path: '/accounting/treasury', query: { tab: 'cheques' } } });
          }
        }
        return out;
      });
      // متأخرة = فات استحقاقها (المكتوب، أو التاريخ + مهلة السداد من الإعدادات)، نفس علامة «متأخرة» في شاشة الفواتير
      case 'invoice-due': return soft(async () => ((await this.kpis.openInvoices(u)).rows as J[]).filter((r) => r.overdue).map((r): Alert => {
        const due = String(r.dueDateEffective).slice(0, 10), n = days(due, today);
        return { key: `invoice-due:${r.id}`, rule: 'invoice-due', level: 'warn', title: 'فاتورة مورد فات استحقاقها', subject: `${r.supplierName || r.supplierId || ''} — فاتورة ${r.invoiceNo || r.internalNo || r.id}`,
          detail: `المتبقي ${Number(r.remaining).toFixed(2)} · متأخرة ${n} يوم`, date: due, value: n, link: { path: '/supplier-invoices', query: { open: r.id } } };
      }));
      case 'guarantee': return soft(async () => {
        if (!(u.permissions.manageUsers || hasPagePermission(u.permissions, 'clients.guarantees', 'view'))) throw new ForbiddenException();
        const [out, inn] = await Promise.all([this.guarantees.list(u, {}), this.received.list(u)]);
        const rows = [...out.items.map((g) => ({ g, who: 'صادر', tab: '' })), ...inn.items.map((g) => ({ g, who: 'وارد', tab: 'received' }))];
        return rows.filter(({ g }) => g.daysLeft != null && g.daysLeft <= th.guaranteeSoonDays).map(({ g, who, tab }): Alert => ({
          key: `guarantee:${g.id}`, rule: 'guarantee', level: g.daysLeft! < 0 ? 'danger' : 'warn', title: g.daysLeft! < 0 ? `خطاب ضمان ${who} انتهى` : `خطاب ضمان ${who} قرب ينتهي`,
          subject: `${g.code}${g.letterNo ? ' — خطاب ' + g.letterNo : ''} — ${g.type}`, detail: `المبلغ ${Number(g.amount).toFixed(2)} · ${expiryText(g.daysLeft!)}`, date: String(g.expiryDate).slice(0, 10), value: g.daysLeft,
          link: { path: '/client-guarantees', query: tab ? { tab } : {} },
        }));
      });
      case 'stock-min': return soft(async () => {
        const ov = await this.kpis.whOverview(u);
        return ov.items.filter((i) => Number(i.minQty) > 0 && Number(i.total) < Number(i.minQty)).map((i): Alert => ({
          key: `stock-min:${i.id}`, rule: 'stock-min', level: Number(i.total) <= 0 ? 'danger' : 'warn', title: Number(i.total) <= 0 ? 'صنف خلص من المخزون' : 'صنف تحت الحد الأدنى',
          subject: `${i.code ? i.code + ' — ' : ''}${i.name}`, detail: `الرصيد ${Number(i.total)} ${i.unit || ''} · الحد الأدنى ${Number(i.minQty)}`, date: '', value: Number(i.total),
          link: { path: '/warehouses', query: { q: i.name || i.code || '' } },
        }));
      });
    }
  }
}
