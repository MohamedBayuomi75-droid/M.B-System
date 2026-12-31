import * as fs from 'node:fs';
import * as path from 'node:path';
import { ROLE_KEYS, ROLE_LABELS, ROLES_REQUIRING_PROJECT_SCOPE } from '../src/authz/roles';
import { KPI_CATALOG } from '../src/kpis/kpi-catalog';
import { ALERT_RULES } from '../src/kpis/alerts.service';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 11.8 (DEC-0150 د-4): مصفوفة الصلاحيات — لكل دور: المؤشرات اللي بتظهرله، والتقارير اللي بتفتح، وقواعد التنبيهات المتاحة، وتعديل الحدود.
 * المصفوفة بتتحسب من السيرفر نفسه (مستخدم لكل دور) ولازم تطابق docs/modules/KPI_PERMISSIONS_MATRIX.md.
 * وكمان: كل خانة = شاشات مصدرها (المؤشر ظاهر ⇔ كل شاشات مصدره بترد 200؛ والقاعدة متاحة ⇔ مصدرها بيفتح).
 * التحديث المقصود: UPDATE_MATRIX=1 npx jest --selectProjects e2e --testPathPatterns kpis-matrix
 */
const FILE = path.resolve(__dirname, '../../docs/modules/KPI_PERMISSIONS_MATRIX.md');
const SOURCES: Record<string, string[]> = {
  'K-01': ['/api/v1/projects'], 'K-02': ['/api/v1/projects'], 'K-03': ['/api/v1/projects'], 'K-04': ['/api/v1/projects'],
  'K-05': ['/api/v1/project-cost'], 'K-06': ['/api/v1/project-cost'], 'K-07': ['/api/v1/projects', '/api/v1/project-cost'], 'K-08': ['/api/v1/gl/reports/statements'],
  'K-09': ['/api/v1/supplier-payments/balances'], 'K-10': ['/api/v1/supplier-invoices'], 'K-11': ['/api/v1/supplier-invoices', '/api/v1/supplier-payments'],
  'K-12': ['/api/v1/warehouses'], 'K-13': ['/api/v1/workers', '/api/v1/dailies/list'], 'K-14': ['/api/v1/dues/table?tab=workers'],
  'K-15': ['/api/v1/equipment', '/api/v1/equipment/daily'], 'K-16': ['/api/v1/leaves'], 'K-17': ['/api/v1/field-items/report'], 'K-18': ['/api/v1/gl/treasuries'],
  'K-19': ['/api/v1/gl/reports/trial-balance', '/api/v1/gl/posting/reconciliation'], 'K-20': ['/api/v1/approvals/inbox'],
};
const RULE_SOURCES: Record<string, string[][]> = {
  budget: [['/api/v1/projects', '/api/v1/project-cost']], 'supplier-age': [['/api/v1/supplier-invoices']], approval: [['/api/v1/approvals/inbox']],
  'project-steps': [['/api/v1/projects']], 'field-item': [['/api/v1/field-items']], 'stock-min': [['/api/v1/warehouses']], 'equip-doc': [['/api/v1/equipment']], 'cheque-due': [['/api/v1/cheques/pending?direction=in']],
    'invoice-due': [['/api/v1/supplier-invoices']], guarantee: [['/api/v1/client-guarantees']],
  'person-doc': [['/api/v1/workers'], ['/api/v1/supervisors'], ['/api/v1/drivers'], ['/api/v1/employees']], document: [['/api/v1/documents/expiry']],
};
const REPORTS: [string, string][] = [
  ['projects', 'المشاريع'], ['suppliers', 'الموردين'], ['warehouses', 'المخازن'], ['labor', 'العمالة'], ['equipment', 'المعدات'],
  ['finance', 'المالية'], ['approvals', 'الاعتمادات'], ['audit', 'سجل التدقيق'],
];

describe('11.8 permissions matrix (KPIs, reports, alerts) per role', () => {
  let t: TestApp;
  let admin: string;
  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    // مشروع تجريبي واحد عشان دور مدير المشروع (لازم له نطاق)
    const r = await sync(t, admin, { changes: [{ collection: 'projects', id: 'pM', op: 'upsert', baseRev: 0, set: { id: 'pM', code: 'PRJ-M', name: 'مشروع المصفوفة', status: 'active' } }] });
    if (r.status !== 200) throw new Error(`seed ${r.status}`);
  }, 60_000);
  afterAll(async () => t?.close());

  it('docs/modules/KPI_PERMISSIONS_MATRIX.md = the server, and every cell = its source screens', async () => {
    const status = async (p: string, tok: string) => (await t.http().get(p).set(bearer(tok))).status;
    const roles = ROLE_KEYS.filter((r) => r !== 'custom');
    const kpiIds = KPI_CATALOG.filter((k) => !k.deferred).map((k) => k.id);
    const rows: { role: string; kpis: Set<string>; reports: Set<string>; rules: Set<string>; edit: boolean }[] = [];
    for (const role of roles) {
      const tok = role === 'admin' ? admin : (await newUser(t, admin, `mx_${role}`, role, (ROLES_REQUIRING_PROJECT_SCOPE as readonly string[]).includes(role) ? { projectScope: ['pM'] } : {})).token;
      const ok = async (p: string) => (await status(p, tok)) === 200;
      const shown = new Set(((await t.http().get('/api/v1/kpis').set(bearer(tok))).body.kpis as { kpiId: string; status: string }[]).filter((k) => k.status !== 'deferred').map((k) => k.kpiId));
      for (const k of kpiIds) {
        const want = (await Promise.all(SOURCES[k].map(ok))).every(Boolean);
        expect([role, k, shown.has(k)]).toEqual([role, k, want]);
      }
      const reports = new Set<string>();
      for (const [r] of REPORTS) if (await ok(`/api/v1/reports/${r}`)) reports.add(r);
      const al = (await t.http().get('/api/v1/alerts').set(bearer(tok))).body;
      const rules = new Set<string>();
      for (const r of al.rules as { id: string; available: boolean }[]) {
        const want = (await Promise.all(RULE_SOURCES[r.id].map(async (g) => (await Promise.all(g.map(ok))).every(Boolean)))).some(Boolean);
        expect([role, r.id, r.available]).toEqual([role, r.id, want]);
        if (r.available) rules.add(r.id);
      }
      expect([role, reports.has('audit')]).toEqual([role, role === 'admin']); // سجل التدقيق للمدير بس
      rows.push({ role, kpis: shown, reports, rules, edit: !!al.canEditThresholds });
    }

    const mark = (b: boolean) => (b ? '✅' : '—');
    const md = [
      '# مصفوفة صلاحيات المؤشرات والتقارير والتنبيهات (المرحلة 11، DEC-0150 د-4)',
      '',
      '> **ملف مولّد من السيرفر** (`server/test/kpis-matrix.e2e-spec.ts`) — ماتعدّلوش بإيدك. الاختبار بيفشل لو الصلاحيات اتغيرت من غير ما الملف يتحدّث.',
      '> التحديث المقصود: `UPDATE_MATRIX=1 npx jest --config jest.config.js --selectProjects e2e --testPathPatterns kpis-matrix` (من `server/`).',
      '> القاعدة: المؤشر بيظهر ⇔ كل شاشات مصدره بتفتح للدور؛ والتقرير بيتبع شاشات مصدره؛ وقاعدة التنبيه متاحة ⇔ مصدرها بيفتح. ونطاق المشاريع بيتطبق فوق ده.',
      '> الأدوار بالقوالب الافتراضية (الدور «مخصص» بيتبع الصلاحيات اللي اتحددتله). الأدوار اللي لازم لها نطاق مشاريع متحدد لها مشروع واحد.',
      '',
      '## المؤشرات',
      '',
      `| الدور | ${kpiIds.join(' | ')} |`,
      `|---|${kpiIds.map(() => ':-:').join('|')}|`,
      ...rows.map((r) => `| ${ROLE_LABELS[r.role as keyof typeof ROLE_LABELS]} (\`${r.role}\`) | ${kpiIds.map((k) => mark(r.kpis.has(k))).join(' | ')} |`),
      '',
      'K-21 وK-22 مؤجلين (د-6، ود-7) — مابيظهروش لحد.',
      '',
      '## التقارير',
      '',
      `| الدور | ${REPORTS.map(([, l]) => l).join(' | ')} |`,
      `|---|${REPORTS.map(() => ':-:').join('|')}|`,
      ...rows.map((r) => `| ${ROLE_LABELS[r.role as keyof typeof ROLE_LABELS]} | ${REPORTS.map(([k]) => mark(r.reports.has(k))).join(' | ')} |`),
      '',
      '## قواعد التنبيهات',
      '',
      `| الدور | ${ALERT_RULES.map((x) => x.label).join(' | ')} | تعديل الحدود |`,
      `|---|${ALERT_RULES.map(() => ':-:').join('|')}|:-:|`,
      ...rows.map((r) => `| ${ROLE_LABELS[r.role as keyof typeof ROLE_LABELS]} | ${ALERT_RULES.map((x) => mark(r.rules.has(x.id))).join(' | ')} | ${mark(r.edit)} |`),
      '',
    ].join('\n');
    if (process.env.UPDATE_MATRIX === '1') fs.writeFileSync(FILE, md);
    expect(fs.existsSync(FILE)).toBe(true);
    expect(fs.readFileSync(FILE, 'utf8') === md ? 'match' : 'KPI_PERMISSIONS_MATRIX.md is stale — run with UPDATE_MATRIX=1 and review the diff').toBe('match');
  }, 300_000);
});
