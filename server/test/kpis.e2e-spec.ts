import * as fs from 'node:fs';
import * as path from 'node:path';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 11.1 — محرك المؤشرات (DEC-0150 د-2/د-3/د-4/د-11): كل مؤشر = مجموع شاشة مصدره بنفس الفلتر (بيتحسب هنا من رد شاشة المصدر نفسها)،
 * والكتالوج = KPI_CATALOG.md، والصلاحية بتتبع شاشة المصدر (المؤشر بيظهر ⇔ شاشات مصدره بترد 200)، ونطاق المشاريع، والمؤجلين.
 * بيانات تجريبية بس.
 */
describe('11.1 KPI engine', () => {
  let t: TestApp;
  let admin: string;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shift = (d: number) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const FROM = shift(-40), TO = today;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const raw = (p: string, tok = admin) => t.http().get(p).set(bearer(tok));
  const get = async (p: string, tok = admin) => { const r = await raw(p, tok); expect(r.status).toBe(200); return r.body; };
  const kpis = async (qs = '', tok = admin) => { const b = await get(`/api/v1/kpis${qs}`, tok); return Object.fromEntries(b.kpis.map((k: { kpiId: string }) => [k.kpiId, k])) as Record<string, { values: Record<string, unknown>; status: string; shadow?: boolean; filter: Record<string, string> }>; };
  const sum2 = (xs: unknown[]) => xs.reduce((s: number, x) => s + Number(x || 0), 0).toFixed(2);
  type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('projects', 'pA', { code: 'PRJ-001', name: 'مشروع الشروق', status: 'active', value: 100000, budget: 1000, progress: 40, end: shift(-5) }),
      up('projects', 'pB', { code: 'PRJ-002', name: 'مشروع النيل', status: 'completed', value: 50000, progress: 100, end: shift(-100) }),
      up('projects', 'pC', { code: 'PRJ-003', name: 'مشروع الواحة', status: 'active', value: 300000, budget: 200000, progress: 10, end: shift(200) }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 300, project: 'مشروع الشروق' }),
      up('workers', 'w2', { code: 'WRK-002', name: 'عامل تاني', status: 'active', dailyWage: 250, project: 'مشروع الواحة' }),
      up('workerAttendance', 'a1', { personType: 'worker', personId: 'w1', workerId: 'w1', date: today, status: 'present', days: 1, dayWage: 300, project: 'مشروع الشروق', deduction: 0 }),
      up('workerAttendance', 'a2', { personType: 'worker', personId: 'w2', workerId: 'w2', date: shift(-3), status: 'present', days: 1.5, dayWage: 250, project: 'مشروع الواحة', deduction: 0 }),
      up('workerAttendance', 'a3', { personType: 'worker', personId: 'w1', workerId: 'w1', date: shift(-90), status: 'present', days: 1, dayWage: 300, project: 'مشروع الشروق', deduction: 0 }),
      up('expenses', 'x1', { date: shift(-2), project: 'مشروع الشروق', lines: [{ item: 'شاي', amount: 1200 }] }),
      up('ledger.suppliers', 'sp1', { name: 'مورد الحديد' }),
      up('ledger.invoices', 'i1', { supplierId: 'sp1', invoiceNo: 'F-1', date: shift(-10), project: 'مشروع الواحة', totalInvoice: 1140, netInvoice: 1100, baseValue: 1000, vat: 140, withheld: 40, isReturn: false }),
      up('ledger.invoices', 'i2', { supplierId: 'sp1', invoiceNo: 'F-2', date: shift(-75), project: 'مشروع الواحة', totalInvoice: 2000, netInvoice: 2000, isReturn: false }),
      up('ledger.invoices', 'i3', { supplierId: 'sp1', invoiceNo: 'F-3', date: shift(-200), project: 'مشروع الواحة', totalInvoice: 500, netInvoice: 500, isReturn: false }),
      up('ledger.payments', 'y1', { supplierId: 'sp1', date: shift(-5), amount: 300, direction: 'pay', invoiceId: 'i1' }),
      up('warehouses.items', 'it1', { code: 'ITM-0001', name: 'أسمنت', unit: 'شكارة', minQty: 50 }),
      up('warehouses.items', 'it2', { code: 'ITM-0002', name: 'رمل', unit: 'م3', minQty: 0 }),
      up('warehouses.locations', 'l1', { name: 'المخزن الرئيسي' }),
      up('warehouses.locations', 'l2', { name: 'مخزن الموقع' }),
      up('warehouses.movements', 'MV-0001', { type: 'in', itemId: 'it1', locationId: 'l1', qty: 20, date: shift(-2) }),
      up('warehouses.movements', 'MV-0002', { type: 'transfer', itemId: 'it1', locationId: 'l1', toLocationId: 'l2', qty: 5, date: shift(-1) }),
      up('warehouses.movements', 'MV-0003', { type: 'in', itemId: 'it2', locationId: 'l1', qty: 9, date: shift(-100) }),
      up('equipment', 'e1', { code: 'EQ-001', name: 'لودر', status: 'working', dailyRate: 1000, dailyCost: 1000 }),
      up('equipment', 'e2', { code: 'EQ-002', name: 'هراس', status: 'maintenance', dailyRate: 500 }),
      up('equipmentDaily', 'ed1', { equipmentId: 'e1', date: shift(-1), project: 'مشروع الشروق', kind: 'work', hours: 8, days: 1 }),
      up('workerPayments', 'pe1', { personType: 'equipment', personId: 'e1', workerId: '', type: 'pay', date: today, amount: 300 }),
      up('leaves', 'lv1', { personKind: 'worker', personId: 'w2', type: 'annual', status: 'pending', from: shift(3), to: shift(4) }),
      up('leaves', 'lv2', { personKind: 'worker', personId: 'w1', type: 'annual', status: 'approved', from: shift(-1), to: shift(1) }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('catalog = KPI_CATALOG.md: every KPI has an approved card with all fields', async () => {
    const cat = (await get('/api/v1/kpis/catalog')).rows as R[];
    expect(cat.map((k) => k.id)).toEqual(Array.from({ length: 22 }, (_, i) => `K-${String(i + 1).padStart(2, '0')}`));
    const md = fs.readFileSync(path.join(__dirname, '../../docs/modules/KPI_CATALOG.md'), 'utf8');
    const cards = md.split(/^### /m).slice(1);
    expect(cards.map((c) => c.slice(0, 4))).toEqual(cat.map((k) => k.id));
    for (const [i, c] of cards.entries()) {
      expect(c).toContain(cat[i].name);
      if (cat[i].deferred) { expect(c).toMatch(/مؤجل/); continue; }
      for (const f of ['التعريف', 'المعادلة', 'المصدر', 'التحديث', 'المسؤول', 'الصلاحية', 'اختبار المطابقة']) expect(c).toMatch(new RegExp(`\\*\\*${f}:\\*\\*`));
      expect(c).toContain(cat[i].owner);
    }
  });

  it('response shape: asOf, default period (this month), deferred K-21/K-22', async () => {
    const b = await get('/api/v1/kpis');
    expect(b.filter).toEqual({ from: `${today.slice(0, 7)}-01`, to: today, projectId: '', projectName: '' });
    expect(b.today).toBe(today);
    expect(b.asOf).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(b.kpis).toHaveLength(22);
    const d = b.kpis.filter((k: R) => k.status === 'deferred');
    expect(d.map((k: R) => [k.kpiId, k.values])).toEqual([['K-21', null], ['K-22', null]]);
    expect(d[0].note).toMatch(/مستني موديول العقود/);
    expect((await get('/api/v1/kpis?ids=K-01,K-09')).kpis.map((k: R) => k.kpiId)).toEqual(['K-01', 'K-09']);
    expect((await raw('/api/v1/kpis?from=2027-13-01')).status).toBe(400);
  });

  /** كل مؤشر = شاشة مصدره بنفس الفلتر */
  const reconcile = async (qs: string, f: { from: string; to: string; project?: R }) => {
    const K = await kpis(qs);
    const pj = f.project;
    const projRows = ((await get('/api/v1/projects')).rows as R[]).filter((p) => !pj || p.id === pj.id);
    const TERM = ['مكتمل', 'متوقف', 'ملغي'];
    const proj = await get('/api/v1/projects');
    if (!pj) expect(K['K-01'].values).toEqual({ active: proj.cards.active, total: proj.cards.count });
    expect(K['K-01'].values.active).toBe(projRows.filter((p) => !TERM.includes(p.stage)).length);
    const prog = projRows.filter((p) => !TERM.includes(p.stage) && p.progress != null && p.progress !== '');
    const w = prog.reduce((s, p) => s + p.shownValue, 0);
    expect(K['K-02'].values.weightedProgress).toBe(w ? Math.round((prog.reduce((s, p) => s + p.progress * p.shownValue, 0) / w) * 10) / 10 : null);
    expect(K['K-03'].values.lateSteps).toBe(projRows.reduce((s, p) => s + p.lateSteps, 0));
    expect(K['K-04'].values.lateProjects).toBe(projRows.filter((p) => p.end && p.end < today && !TERM.includes(p.stage)).length);
    const comp = await get(`/api/v1/project-cost?from=${f.from}&to=${f.to}`);
    const compRows = (comp.rows as R[]).filter((r) => !pj || r.name === pj.name);
    expect(K['K-05'].values.total).toBe(pj ? sum2(compRows.map((r) => r.new.total)) : Number(comp.totals.new.total).toFixed(2));
    const all = ((await get('/api/v1/project-cost')).rows as R[]).filter((r) => !pj || r.name === pj.name);
    const wb = all.filter((r) => r.registered && r.new.budget > 0);
    expect(K['K-06'].values).toEqual({ withBudget: wb.length, over90: wb.filter((r) => r.new.total / r.new.budget >= 0.9).length, over100: wb.filter((r) => r.new.budgetStatus === 'over').length, warnPct: 90 });
    const valued = projRows.filter((p) => Number(p.value) > 0);
    const cost = sum2(valued.map((p) => all.find((r) => r.name === p.name)?.new.total ?? 0));
    expect(K['K-07'].values).toEqual({ projects: valued.length, value: sum2(valued.map((p) => p.value)), cost, profit: (Number(sum2(valued.map((p) => p.value))) - Number(cost)).toFixed(2) });
    const st = await get(`/api/v1/gl/reports/statements?from=${f.from}&to=${f.to}`);
    if (!pj) expect(K['K-08'].values).toEqual({ revenue: st.income.revenue.total, expenses: st.income.expenses.total, profit: st.income.netProfit });
    expect(K['K-08'].shadow).toBe(st.shadow);
    const bal = (await get('/api/v1/supplier-payments/balances')) as R[];
    expect(K['K-09'].values).toEqual({ total: sum2(bal.map((r) => r.balance)), suppliers: bal.filter((r) => Number(r.balance) > 0).length, differs: bal.filter((r) => r.differs).length });
    const inv = ((await get('/api/v1/supplier-invoices?mode=invoices')).rows as R[]).filter((r) => r.remaining > 0);
    const age = (r: R) => Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${r.date}T12:00:00Z`)) / 86400000);
    const v10 = K['K-10'].values;
    expect(v10.total).toBe(sum2(inv.map((r) => r.remaining)));
    expect(Number(v10.d0_30) + Number(v10.d31_60) + Number(v10.d61_90) + Number(v10.d90p)).toBeCloseTo(Number(v10.total), 2);
    expect(v10.d90p).toBe(sum2(inv.filter((r) => age(r) > 90).map((r) => r.remaining)));
    const invP = await get(`/api/v1/supplier-invoices?from=${f.from}&to=${f.to}`), payP = await get(`/api/v1/supplier-payments?from=${f.from}&to=${f.to}&direction=pay`);
    expect(K['K-11'].values).toEqual({ invoices: invP.totals.count, invoicesNet: Number(invP.totals.net).toFixed(2), payments: payP.totals.count, paid: Number(payP.totals.total).toFixed(2) });
    const wh = await get('/api/v1/warehouses');
    const mv = ((await get('/api/v1/warehouses/movements')) as R[]).filter((m) => m.date >= f.from && m.date <= f.to);
    expect(K['K-12'].values).toEqual({ items: wh.items.length, belowMin: wh.items.filter((i: R) => i.minQty > 0 && Number(i.total) < i.minQty).length, movements: mv.length, transfers: mv.filter((m) => m.type === 'transfer').length, movementsAll: wh.movementsCount });
    const pq = pj ? `&project=${encodeURIComponent(pj.name)}` : '';
    const dl = (await get(`/api/v1/dailies/list?from=${f.from}&to=${f.to}${pq}`)).rows as R[], dt = (await get(`/api/v1/dailies/list?from=${today}&to=${today}${pq}`)).rows as R[];
    const wk = (await get('/api/v1/workers')).rows as R[];
    expect(K['K-13'].values).toEqual({ activeWorkers: wk.filter((x) => x.statusTone === 'ok').length, attendanceDays: dl.reduce((s, r) => s + r.credit, 0), records: dl.length, presentToday: dt.filter((r) => r.credit > 0).length });
    const dues = await Promise.all(['workers', 'supervisors', 'drivers'].map(async (tab) => Number((await get(`/api/v1/dues/table?tab=${tab}`)).cards.bal).toFixed(2)));
    expect(K['K-14'].values).toEqual({ workers: dues[0], supervisors: dues[1], drivers: dues[2], total: sum2(dues) });
    const eq = (await get('/api/v1/equipment')).rows as R[], ed = await get(`/api/v1/equipment/daily?from=${f.from}&to=${f.to}${pq}`);
    expect(K['K-15'].values).toEqual({ total: eq.length, outOfService: eq.filter((e) => ['maintenance', 'stopped'].includes(e.status)).length, operated: (ed.rows as R[]).filter((r) => r.records > 0).length, hours: ed.cards.hours, cost: Number(ed.cards.cost).toFixed(2) });
    const lv = await get('/api/v1/leaves');
    expect(K['K-16'].values).toEqual({ pending: lv.cards.pending, onLeaveToday: (lv.rows as R[]).filter((l) => l.status === 'approved' && l.from <= today && (l.to || l.from) >= today).length });
    const fi = await get(`/api/v1/field-items/report?from=${f.from}&to=${f.to}${pj ? `&projectId=${pj.id}` : ''}`);
    expect(K['K-17'].values).toEqual({ total: fi.totals.total, open: fi.totals.open, pending: fi.totals.pending, overdue: fi.totals.overdue, closed: fi.totals.closed, avgCloseDays: fi.totals.avgCloseDays });
    const tr = await get('/api/v1/gl/treasuries');
    expect(K['K-18'].values.total).toBe(sum2((tr.rows as R[]).filter((x) => x.active).map((x) => x.balance)));
    const tb = await get(`/api/v1/gl/reports/trial-balance?to=${today}`), rc = await get(`/api/v1/gl/posting/reconciliation?asOf=${today}`);
    expect(K['K-19'].values).toEqual({ balanced: tb.balanced, reconciled: rc.reconciled, unexplained: rc.suppliers.summary.unexplainedCount + rc.people.summary.unexplainedCount });
    const ib = (await get('/api/v1/approvals/inbox')) as R[];
    expect(K['K-20'].values.pending).toBe(ib.length);
    return K;
  };

  it('reconciliation: every KPI = its source screen with the same filter (period)', async () => {
    const K = await reconcile(`?from=${FROM}&to=${TO}`, { from: FROM, to: TO });
    // أرقام البيانات التجريبية نفسها (للتأكد إن المطابقة مش على أصفار)
    expect(K['K-01'].values).toEqual({ active: 2, total: 3 });
    expect(K['K-02'].values.weightedProgress).toBe(17.5); // (40×100000 + 10×300000) ÷ 400000
    expect(K['K-04'].values.lateProjects).toBe(1);
    expect(K['K-06'].values).toEqual({ withBudget: 2, over90: 1, over100: 1, warnPct: 90 });
    expect(K['K-10'].values).toMatchObject({ d0_30: '800.00', d61_90: '2000.00', d90p: '500.00', total: '3300.00', invoices: 3 });
    expect(K['K-11'].values).toEqual({ invoices: 1, invoicesNet: '1100.00', payments: 1, paid: '300.00' });
    expect(K['K-12'].values).toEqual({ items: 2, belowMin: 1, movements: 2, transfers: 1, movementsAll: 3 });
    expect(K['K-13'].values).toMatchObject({ activeWorkers: 1, attendanceDays: 2.5, records: 2, presentToday: 1 });
    expect(K['K-15'].values).toMatchObject({ total: 2, outOfService: 1, operated: 1 });
    expect(K['K-16'].values).toEqual({ pending: 1, onLeaveToday: 1 });
  });

  it('reconciliation with a project filter; unknown project = 404', async () => {
    const pA = ((await get('/api/v1/projects')).rows as R[]).find((p) => p.id === 'pA');
    const K = await reconcile(`?from=${FROM}&to=${TO}&projectId=pA`, { from: FROM, to: TO, project: pA });
    expect(K['K-01'].values).toEqual({ active: 1, total: 1 });
    expect(K['K-13'].values).toMatchObject({ attendanceDays: 1, presentToday: 1 });
    expect(K['K-01'].filter.projectId).toBe('pA');
    expect(K['K-09'].filter.projectId).toBe(''); // مؤشر مالوش فلتر مشروع
    expect((await raw('/api/v1/kpis?projectId=nope')).status).toBe(404);
  });

  it('11.3 projects report: rows = source screens, portfolio totals = KPIs K-01…K-08 (with and without a project)', async () => {
    for (const pid of ['', 'pA']) {
      const qs = `?from=${FROM}&to=${TO}${pid ? `&projectId=${pid}` : ''}`;
      const rep = await get(`/api/v1/reports/projects${qs}`), K = await kpis(qs);
      const T = rep.totals;
      expect([T.active, T.projects]).toEqual([K['K-01'].values.active, K['K-01'].values.total]);
      expect(T.weightedProgress).toBe(K['K-02'].values.weightedProgress);
      expect(T.lateSteps).toBe(K['K-03'].values.lateSteps);
      expect(T.late).toBe(K['K-04'].values.lateProjects);
      expect((Number(T.costPeriod) + Number(rep.unregistered.costPeriod)).toFixed(2)).toBe(K['K-05'].values.total);
      expect([T.withBudget, T.over]).toEqual([K['K-06'].values.withBudget, K['K-06'].values.over100]);
      expect(T.warn).toBe(K['K-06'].values.over90);
      expect([T.value, T.estProfit]).toEqual([K['K-07'].values.value, K['K-07'].values.profit]);
      if (pid) expect(T.accounting).toEqual(K['K-08'].values);
      expect(rep.shadow).toBe(false);
      // كل صف = شاشة المشاريع وشاشة التكلفة الشاملة
      const proj = ((await get('/api/v1/projects')).rows as R[]).filter((p) => !pid || p.id === pid);
      const life = (await get('/api/v1/project-cost')).rows as R[], per = (await get(`/api/v1/project-cost?from=${FROM}&to=${TO}`)).rows as R[];
      expect(rep.rows.map((r: R) => r.id)).toEqual(proj.map((p) => p.id));
      for (const r of rep.rows as R[]) {
        const p = proj.find((x) => x.id === r.id)!, L = life.find((x) => x.name === p.name), Pd = per.find((x) => x.name === p.name);
        expect([r.stage, r.progress, r.lateSteps, r.end]).toEqual([p.stage, p.progress ?? null, p.lateSteps, p.end || '']);
        expect([r.costTotal, r.costPeriod]).toEqual([Number(L?.new.total ?? 0).toFixed(2), Number(Pd?.new.total ?? 0).toFixed(2)]);
        if (L && L.new.budget > 0) expect(r.budgetState === 'over').toBe(L.new.budgetStatus === 'over');
      }
    }
    const pA = (await get(`/api/v1/reports/projects?from=${FROM}&to=${TO}&projectId=pA`)).rows[0];
    expect(pA).toMatchObject({ code: 'PRJ-001', active: true, late: true, value: '100000.00', budget: '1000.00', budgetState: 'over' });
    expect(pA.estProfit).toBe((100000 - Number(pA.costTotal)).toFixed(2));
    expect((await raw('/api/v1/reports/projects?projectId=nope')).status).toBe(404);
  });

  it('11.3 projects report permissions: needs projects; costs and accounting columns follow their own permission; project scope', async () => {
    const pm = await newUser(t, admin, 'kp_rep_pm', 'projectManager', { projectScope: ['pA'] });
    const r = await raw('/api/v1/reports/projects', pm.token);
    expect(r.status).toBe(200);
    expect(r.body.rows.map((x: R) => x.id)).toEqual(['pA']);
    const canCost = (await raw('/api/v1/project-cost', pm.token)).status === 200, canGl = (await raw('/api/v1/gl/reports/statements', pm.token)).status === 200;
    expect(r.body.can).toEqual({ costs: canCost, accounting: canGl });
    if (!canCost) expect(r.body.rows[0].costTotal).toBeNull();
    if (!canGl) expect(r.body.rows[0].accounting).toBeNull();
    const gl = await newUser(t, admin, 'kp_rep_gl', 'glAccountant');
    expect((await raw('/api/v1/reports/projects', gl.token)).status).toBe((await raw('/api/v1/projects', gl.token)).status);
  });

  it('11.4 suppliers report: rows = source screens, totals = KPIs K-09…K-11', async () => {
    const qs = `?from=${FROM}&to=${TO}`;
    const [r, K, bal] = await Promise.all([get(`/api/v1/reports/suppliers${qs}`), kpis(qs), get('/api/v1/supplier-payments/balances')]);
    expect(r.filter).toEqual({ from: FROM, to: TO });
    expect(r.can).toEqual({ balances: true, invoices: true, payments: true });
    expect(r.totals.balance).toBe(K['K-09'].values.total);
    expect([r.totals.withBalance, r.totals.differs]).toEqual([K['K-09'].values.suppliers, K['K-09'].values.differs]);
    expect({ ...r.totals.aging, total: r.totals.openTotal, invoices: r.totals.openInvoices }).toEqual(K['K-10'].values);
    expect({ invoices: r.totals.invoices, invoicesNet: r.totals.invoicesNet, payments: r.totals.payments, paid: r.totals.paid }).toEqual(K['K-11'].values);
    const sp1 = r.rows.find((x: R) => x.supplierId === 'sp1');
    expect(sp1.balance).toBe(Number((bal as R[]).find((b) => b.supplierId === 'sp1')!.balance).toFixed(2));
    expect(sp1).toMatchObject({ name: 'مورد الحديد', aging: { d0_30: '800.00', d31_60: '0.00', d61_90: '2000.00', d90p: '500.00' }, openTotal: '3300.00', openInvoices: 3, oldestDays: 200,
      invoices: 1, invoicesNet: '1100.00', payments: 1, paid: '300.00' });
    expect(r.buckets.map((b: R) => b.key)).toEqual(['d0_30', 'd31_60', 'd61_90', 'd90p']);
    expect((await raw('/api/v1/reports/suppliers?from=2027-13-01')).status).toBe(400);
  });

  it('11.4 warehouses report: balance and min = warehouses screen, period movement, closing = balance, one location; totals = K-12', async () => {
    const qs = `?from=${FROM}&to=${TO}`;
    const [r, K, wh] = await Promise.all([get(`/api/v1/reports/warehouses${qs}`), kpis(qs), get('/api/v1/warehouses')]);
    const k12 = K['K-12'].values;
    expect([r.totals.items, r.totals.belowMin, r.totals.movements]).toEqual([k12.items, k12.belowMin, k12.movements]);
    for (const row of r.rows as R[]) {
      const i = (wh.items as R[]).find((x) => x.id === row.id)!;
      expect([row.qty, row.minQty ?? 0, row.belowMin]).toEqual([Number(i.total), Number(i.minQty), Number(i.minQty) > 0 && Number(i.total) < Number(i.minQty)]);
      expect(row.closing).toBe(row.qty); // الفترة لحد النهارده
    }
    const by = (x: R, id: string) => (x.rows as R[]).find((y) => y.id === id)!;
    expect(by(r, 'it1')).toMatchObject({ qty: 20, opening: 0, in: 20, out: 0, trIn: 0, trOut: 0, closing: 20, belowMin: true, shortage: 30, moves: 2 });
    expect(by(r, 'it2')).toMatchObject({ qty: 9, opening: 9, in: 0, closing: 9, moves: 0, minQty: null, belowMin: false });
    const l1 = await get(`/api/v1/reports/warehouses${qs}&locationId=l1`), l2 = await get(`/api/v1/reports/warehouses${qs}&locationId=l2`);
    expect(l1.filter).toMatchObject({ locationId: 'l1', locationName: 'المخزن الرئيسي' });
    expect(by(l1, 'it1')).toMatchObject({ qty: 15, in: 20, trOut: 5, closing: 15, belowMin: true });
    expect(by(l2, 'it1')).toMatchObject({ qty: 5, in: 0, trIn: 5, closing: 5 });
    expect(by(l1, 'it1').qty + by(l2, 'it1').qty).toBe(by(r, 'it1').qty);
    const old = await get(`/api/v1/reports/warehouses?from=${shift(-150)}&to=${shift(-50)}`);
    expect(by(old, 'it2')).toMatchObject({ opening: 0, in: 9, closing: 9, moves: 1 });
    expect(by(old, 'it1')).toMatchObject({ opening: 0, in: 0, closing: 0 });
    expect((await raw('/api/v1/reports/warehouses?locationId=nope')).status).toBe(404);
  });

  it('11.4 reports permissions follow the source screens', async () => {
    for (const [name, role] of [['kp_r4_wh', 'warehouse'], ['kp_r4_led', 'ledgerAccountant'], ['kp_r4_v', 'viewer']]) {
      const u = await newUser(t, admin, name, role);
      const st = async (p: string) => (await raw(p, u.token)).status;
      expect(await st('/api/v1/reports/warehouses')).toBe(await st('/api/v1/warehouses'));
      const canBal = (await st('/api/v1/supplier-payments/balances')) === 200, canInv = (await st('/api/v1/supplier-invoices')) === 200;
      const r = await raw('/api/v1/reports/suppliers', u.token);
      expect(r.status).toBe(canBal || canInv ? 200 : 403);
      if (r.status === 200) expect(r.body.can).toMatchObject({ balances: canBal, invoices: canInv });
    }
  });

  it('11.5 labor report: attendance = dailies, balances = dues; totals = KPIs K-13 and K-14; project filter on attendance only', async () => {
    const qs = `?from=${FROM}&to=${TO}`;
    const [r, K, dl] = await Promise.all([get(`/api/v1/reports/labor${qs}`), kpis(qs), get(`/api/v1/dailies/list${qs}`)]);
    expect(r.can).toEqual({ attendance: true, wages: true, dues: true });
    expect([r.totals.attendanceDays, r.totals.records]).toEqual([K['K-13'].values.attendanceDays, K['K-13'].values.records]);
    expect(r.totals.balance).toEqual(K['K-14'].values);
    expect(r.totals.net).toBe(sum2((dl.rows as R[]).map((x) => x.net)));
    const by = (x: R, id: string) => (x.rows as R[]).find((y) => y.kind === 'worker' && y.id === id)!;
    expect(by(r, 'w1')).toMatchObject({ code: 'WRK-001', name: 'عامل أول', days: 1, records: 1 });
    expect(by(r, 'w2')).toMatchObject({ days: 1.5, records: 1 });
    const per = (await get(`/api/v1/dues/table?tab=workers&from=${FROM}&to=${TO}`)).rows as R[], life = (await get('/api/v1/dues/table?tab=workers')).rows as R[];
    for (const id of ['w1', 'w2']) {
      expect(by(r, id).due).toBe(Number(per.find((x) => x.id === id)!.due).toFixed(2));
      expect(by(r, id).balance).toBe(Number(life.find((x) => x.id === id)!.bal).toFixed(2));
    }
    const pa = await get(`/api/v1/reports/labor${qs}&projectId=pA`), KA = await kpis(`${qs}&projectId=pA`);
    expect(pa.filter).toMatchObject({ projectId: 'pA', projectName: 'مشروع الشروق' });
    expect(pa.rows.map((x: R) => x.id)).toEqual(['w1']);
    expect([pa.totals.attendanceDays, pa.totals.records, pa.totals.balance, pa.can.dues]).toEqual([KA['K-13'].values.attendanceDays, KA['K-13'].values.records, null, false]);
    expect((await raw('/api/v1/reports/labor?projectId=nope')).status).toBe(404);
  });

  it('11.5 equipment report: rows = equipment daily grid, totals = KPI K-15, project filter', async () => {
    const qs = `?from=${FROM}&to=${TO}`;
    const [r, K, ed] = await Promise.all([get(`/api/v1/reports/equipment${qs}`), kpis(qs), get(`/api/v1/equipment/daily${qs}`)]);
    const k15 = K['K-15'].values;
    expect({ total: r.totals.total, outOfService: r.totals.outOfService, operated: r.totals.operated, hours: r.totals.hours, cost: r.totals.cost }).toEqual(k15);
    expect(r.rows.map((x: R) => x.id)).toEqual((ed.rows as R[]).map((x) => x.id));
    const e1 = (r.rows as R[]).find((x) => x.id === 'e1')!, e2 = (r.rows as R[]).find((x) => x.id === 'e2')!;
    expect(e1).toMatchObject({ records: 1, days: 1, hours: 8, workRecords: 1, idleRecords: 0, outOfService: false, cost: Number((ed.rows as R[]).find((x) => x.id === 'e1')!.cost).toFixed(2) });
    expect(e1.costPerHour).toBe((Number(e1.cost) / 8).toFixed(2));
    expect(e2).toMatchObject({ records: 0, hours: 0, outOfService: true, costPerHour: null });
    // المستحق والمدفوع في الفترة والباقي للنهارده = صفوف المستحقات (زي تقرير العمالة)
    const per = (await get(`/api/v1/dues/table?tab=equipment&from=${FROM}&to=${TO}`)).rows as R[], life = (await get('/api/v1/dues/table?tab=equipment')).rows as R[];
    expect(r.can).toEqual({ dues: true });
    for (const id of ['e1', 'e2']) {
      const x = (r.rows as R[]).find((y) => y.id === id)!, p = per.find((y) => y.id === id)!;
      expect([x.due, x.paid, x.balance]).toEqual([Number(p.due).toFixed(2), Number(p.paid).toFixed(2), Number(life.find((y) => y.id === id)!.bal).toFixed(2)]);
    }
    expect([e1.due, e1.paid, e1.balance]).toEqual(['1000.00', '300.00', '700.00']);
    expect([r.totals.due, r.totals.paid, r.totals.balance]).toEqual(['1000.00', '300.00', '700.00']);
    expect(Number(e1.cost)).toBeGreaterThan(0);
    const pa = await get(`/api/v1/reports/equipment${qs}&projectId=pA`), pc = await get(`/api/v1/reports/equipment${qs}&projectId=pC`);
    expect([pa.rows.map((x: R) => x.id), pc.rows.length, pa.totals.cost]).toEqual([['e1'], 0, (await kpis(`${qs}&projectId=pA`))['K-15'].values.cost]);
    expect([pa.can.dues, pa.rows[0].paid, pa.totals.balance]).toEqual([false, null, null]); // المستحقات مش متقسمة بالمشروع
    expect((await raw('/api/v1/reports/equipment?projectId=nope')).status).toBe(404);
  });

  it('11.5 reports permissions follow the source screens', async () => {
    for (const [name, role, extra] of [['kp_r5_v', 'viewer', {}], ['kp_r5_wh', 'warehouse', {}], ['kp_r5_pm', 'projectManager', { projectScope: ['pA'] }], ['kp_r5_pay', 'payroll', {}]] as [string, string, R][]) {
      const u = await newUser(t, admin, name, role, extra);
      const st = async (p: string) => (await raw(p, u.token)).status;
      const canAtt = (await st('/api/v1/dailies/list')) === 200, canDues = (await st('/api/v1/dues/table?tab=workers')) === 200;
      const lr = await raw('/api/v1/reports/labor', u.token);
      expect([name, lr.status]).toEqual([name, canAtt || canDues ? 200 : 403]);
      if (lr.status === 200) expect(lr.body.can).toMatchObject({ attendance: canAtt, dues: canDues });
      const canEq = (await st('/api/v1/equipment')) === 200 && (await st('/api/v1/equipment/daily')) === 200;
      const er = await raw('/api/v1/reports/equipment', u.token);
      expect([name, er.status]).toEqual([name, canEq ? 200 : 403]);
      if (er.status === 200) expect([name, er.body.can, er.body.totals.balance === null, er.body.rows.every((x: R) => (x.balance === null) === !canDues)]).toEqual([name, { dues: canDues }, !canDues, true]);
    }
  });

  it('11.6 finance panel: income statement and balance sheet = statements screen; totals = KPIs K-08, K-18, K-19; shadow; permissions', async () => {
    const qs = `?from=${FROM}&to=${TO}`;
    const [r, K, st] = await Promise.all([get(`/api/v1/reports/finance${qs}`), kpis(qs), get(`/api/v1/gl/reports/statements${qs}`)]);
    expect(r.shadow).toBe(K['K-08'].shadow);
    expect({ revenue: r.income.revenue, expenses: r.income.expenses, profit: r.income.netProfit }).toEqual(K['K-08'].values);
    expect(r.income.revenueGroups.map((g: R) => g.code)).toEqual((st.income.revenue.groups as R[]).map((g) => g.code));
    expect(r.balanceSheet).toMatchObject({ assets: Number(st.balanceSheet.assets.total).toFixed(2), balanced: st.balanceSheet.balanced });
    expect(r.treasuries).toEqual({ total: K['K-18'].values.total, count: K['K-18'].values.count });
    expect([r.checks.trialBalanced, r.checks.reconciled, r.checks.unexplained]).toEqual([K['K-19'].values.balanced, K['K-19'].values.reconciled, K['K-19'].values.unexplained]);
    for (const [name, role] of [['kp_r6_v', 'viewer'], ['kp_r6_wh', 'warehouse'], ['kp_r6_gl', 'glAccountant']]) {
      const x = await newUser(t, admin, name, role);
      expect([name, (await raw('/api/v1/reports/finance', x.token)).status]).toEqual([name, (await raw('/api/v1/gl/reports/statements', x.token)).status]);
    }
  });

  it('11.6 pending approvals: my inbox oldest first with age and stale flag; totals = K-20', async () => {
    const [adm] = await t.ds.query(`SELECT id FROM users WHERE username = 'admin'`);
    const sub = await newUser(t, admin, 'kp_ap_sub', 'ledgerAccountant');
    const post = (tok: string, p: string, body: unknown, idem?: string) => { const q = t.http().post(p).set(bearer(tok)); if (idem) q.set('idempotency-key', idem); return q.send(body as object); };
    expect((await post(admin, '/api/v1/approvals/config/document-types', { code: 'kp-doc', name: 'مستند تجريبي', module: 'ledger.invoices' })).status).toBe(201);
    expect((await post(admin, '/api/v1/approvals/config/workflows', { documentType: 'kp-doc', allowSelfApproval: false, allowSameApproverAcrossLevels: false, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: adm.id }] }] })).status).toBe(201);
    for (const [doc, amount] of [['kp-1', '100'], ['kp-2', '250']]) {
      const s = await post(sub.token, '/api/v1/approvals/requests', { documentType: 'kp-doc', documentId: doc, amount }, `kp-ap-${doc}-${Date.now()}`);
      expect(s.status).toBe(201);
    }
    await t.ds.query(`UPDATE approval_requests SET submitted_at = now() - interval '6 days' WHERE document_id = 'kp-1'`);
    // D-0030: اتقدّم 12:30 بالليل بتوقيت القاهرة النهارده (= 10:30 مساءً امبارح بتوقيت UTC) ← عمره صفر مش يوم، في أي ساعة الاختبار يشتغل
    await t.ds.query(`UPDATE approval_requests SET submitted_at = (date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') + interval '30 minutes') AT TIME ZONE 'Africa/Cairo' WHERE document_id = 'kp-2'`);
    const [r, K, inbox] = await Promise.all([get('/api/v1/reports/approvals'), kpis(), get('/api/v1/approvals/inbox')]);
    expect({ ...r.totals, staleDays: r.staleDays }).toEqual(K['K-20'].values);
    expect(r.rows.length).toBe((inbox as R[]).length);
    expect(r.rows.map((x: R) => x.documentId).slice(0, 2)).toEqual(['kp-1', 'kp-2']);
    expect(r.rows[0]).toMatchObject({ documentName: 'مستند تجريبي', amount: '100.00', ageDays: 6, stale: true });
    expect(r.rows[1]).toMatchObject({ ageDays: 0, stale: false });
    expect((await get('/api/v1/reports/approvals', sub.token)).totals.pending).toBe(0); // مش هو المعتمد
  });

  it('11.6 audit report: data changes, module events and security events; filters, paging, labels; admin only', async () => {
    const qs = `?from=${FROM}&to=${TO}`;
    const r = await get(`/api/v1/reports/audit${qs}`);
    expect(r.totals.bySource.data).toBeGreaterThan(0);
    expect(r.totals.bySource.security).toBeGreaterThan(0);
    expect(r.totals.entries).toBe(r.totals.bySource.data + r.totals.bySource.event + r.totals.bySource.security);
    const at = (r.rows as R[]).map((x) => x.at);
    expect(at).toEqual([...at].sort().reverse());
    const pA = await get(`/api/v1/reports/audit${qs}&source=data&entity=projects&q=pA`);
    expect(pA.rows.length).toBeGreaterThan(0);
    expect((pA.rows as R[]).every((x) => x.source === 'data' && x.entity === 'projects' && x.entityId === 'pA')).toBe(true);
    expect(pA.rows[pA.rows.length - 1]).toMatchObject({ sourceLabel: 'تعديل بيانات', actionLabel: 'إضافة', entityLabel: 'المشاريع', username: 'admin' });
    expect(pA.rows[pA.rows.length - 1].fields).toEqual(expect.arrayContaining(['name', 'code']));
    await newUser(t, admin, 'kp_r6_audit', 'viewer');
    const sec = await get(`/api/v1/reports/audit${qs}&source=security&q=kp_r6_audit`);
    expect((sec.rows as R[]).some((x) => x.action === 'users.create' && x.actionLabel === 'إضافة مستخدم')).toBe(true);
    const [adm] = await t.ds.query(`SELECT id FROM users WHERE username = 'admin'`);
    const mine = await get(`/api/v1/reports/audit${qs}&userId=${adm.id}`);
    expect((mine.rows as R[]).every((x) => x.userId === adm.id)).toBe(true);
    const p1 = await get(`/api/v1/reports/audit${qs}&limit=2`), p2 = await get(`/api/v1/reports/audit${qs}&limit=2&offset=2`);
    expect([p1.rows.length, p2.rows.length]).toEqual([2, 2]);
    expect(p1.rows.map((x: R) => x.key)).not.toEqual(expect.arrayContaining([p2.rows[0].key]));
    expect((await raw(`/api/v1/reports/audit?source=bad`)).status).toBe(400);
    const empty = await get(`/api/v1/reports/audit?from=2001-01-01&to=2001-01-31`);
    expect(empty.totals.entries).toBe(0);
    // للمدير بس (قرار 11.7): المشاهد والمدير المالي والمحاسب والمخازن لأ
    for (const [name, role, want] of [['kp_r6_v2', 'viewer', 403], ['kp_r6_fm2', 'financeManager', 403], ['kp_r6_gl2', 'glAccountant', 403], ['kp_r6_wh2', 'warehouse', 403]] as [string, string, number][]) {
      const x = await newUser(t, admin, name, role);
      expect([name, (await raw('/api/v1/reports/audit', x.token)).status]).toEqual([name, want]);
    }
  });

  it('11.7 alerts: every rule = its source with the default thresholds (d-9); danger first; each alert opens its document', async () => {
    expect((await sync(t, admin, { changes: [
      up('workers', 'w3', { code: 'WRK-003', name: 'عامل البطاقة المنتهية', status: 'active', dailyWage: 200, idCardExpiry: shift(-2) }),
      up('workers', 'w4', { code: 'WRK-004', name: 'عامل البطاقة القريبة', status: 'active', dailyWage: 200, idCardExpiry: shift(10) }),
      up('workers', 'w5', { code: 'WRK-005', name: 'عامل البطاقة السليمة', status: 'active', dailyWage: 200, idCardExpiry: shift(100) }),
    ] })).status).toBe(200);
    const a = await get('/api/v1/alerts');
    expect(a.thresholds).toEqual({ budgetWarnPct: 90, supplierAgeDays: 90, approvalDays: 3, docSoonDays: 30, archiveSoonDays: 30, archiveLaterDays: 60, guaranteeSoonDays: 30, chequeSoonDays: 7, invoiceDueDays: 30 });
    expect(a.canEditThresholds).toBe(true);
    const by = (rule: string) => (a.rows as R[]).filter((x) => x.rule === rule);
    const K = await kpis();
    expect([by('budget').length, by('budget').filter((x) => x.level === 'danger').length]).toEqual([K['K-06'].values.over90, K['K-06'].values.over100]);
    expect(by('budget').find((x) => x.key === 'budget:pA')).toMatchObject({ level: 'danger', link: { path: '/projects', query: { open: 'pA' } } });
    const inv = ((await get('/api/v1/supplier-invoices?mode=invoices')).rows as R[]).filter((r) => Number(r.remaining) > 0);
    const old = (days: number) => inv.filter((r) => (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${String(r.date).slice(0, 10)}T12:00:00Z`)) / 86400000 > days).map((r) => `supplier-age:${r.id}`).sort();
    expect(by('supplier-age').map((x) => x.key).sort()).toEqual(old(90));
    expect(old(90)).toEqual(['supplier-age:i3']);
    expect(by('supplier-age')[0].link).toEqual({ path: '/supplier-invoices', query: { open: 'i3' } });
    expect(by('approval').length).toBe(K['K-20'].values.stale);
    expect(by('approval').length).toBeGreaterThan(0); // طلب kp-1 (من 6 أيام)
    expect(by('approval')[0].link.path).toBe('/approvals');
    expect(by('project-steps').length).toBe(K['K-03'].values.projects);
    expect(by('field-item').length).toBe(((await get('/api/v1/field-items?overdue=1')).rows as R[]).length);
    expect(by('person-doc').map((x) => [x.key, x.level])).toEqual(expect.arrayContaining([['person-doc:workers:w3:idCardExpiry', 'danger'], ['person-doc:workers:w4:idCardExpiry', 'warn']]));
    expect(by('person-doc').some((x) => x.key.includes(':w5:'))).toBe(false);
    expect(by('person-doc').find((x) => x.key.includes(':w3:'))!.link).toEqual({ path: '/workers', query: { open: 'w3' } });
    expect(by('stock-min').map((x) => x.key)).toEqual(['stock-min:it1']);
    expect(by('stock-min').length).toBe(K['K-12'].values.belowMin);
    const lv = (a.rows as R[]).map((x) => x.level);
    expect(lv).toEqual([...lv].sort((x, y) => (x === y ? 0 : x === 'danger' ? -1 : 1)));
    expect(a.totals).toMatchObject({ total: a.rows.length, danger: lv.filter((x) => x === 'danger').length, warn: lv.filter((x) => x === 'warn').length });
    expect((a.rules as R[]).map((r) => [r.id, r.available, r.count])).toEqual((a.rules as R[]).map((r) => [r.id, true, by(r.id).length]));
    const f = await get('/api/v1/alerts?rule=person-doc&level=warn');
    expect((f.rows as R[]).every((x) => x.rule === 'person-doc' && x.level === 'warn') && f.rows.length > 0).toBe(true);
    expect(f.totals.total).toBe(a.totals.total);
    expect((await raw('/api/v1/alerts?rule=bad')).status).toBe(400);
  });

  it('11.7 thresholds: saved in settings (admin / finance manager), drive both the alerts and the KPIs, audited; validation', async () => {
    const put = (body: unknown, tok = admin) => t.http().put('/api/v1/alerts/thresholds').set(bearer(tok)).send(body as object);
    const v = await newUser(t, admin, 'kp_r7_v', 'viewer');
    expect((await put({ approvalDays: 10 }, v.token)).status).toBe(403);
    expect((await get('/api/v1/alerts', v.token)).canEditThresholds).toBe(false);
    expect((await put({ budgetWarnPct: 10 })).status).toBe(400);
    expect((await put({ supplierAgeDays: 'x' })).status).toBe(400);
    const s = await put({ budgetWarnPct: 95, supplierAgeDays: 60, approvalDays: 10, docSoonDays: 5 });
    expect(s.status).toBe(200);
    expect(s.body.thresholds).toEqual({ budgetWarnPct: 95, supplierAgeDays: 60, approvalDays: 10, docSoonDays: 5, archiveSoonDays: 30, archiveLaterDays: 60, guaranteeSoonDays: 30, chequeSoonDays: 7, invoiceDueDays: 30 });
    const a = await get('/api/v1/alerts');
    const keys = (rule: string) => (a.rows as R[]).filter((x) => x.rule === rule).map((x) => x.key).sort();
    expect(keys('supplier-age')).toEqual(['supplier-age:i2', 'supplier-age:i3']);
    expect(keys('approval')).toEqual([]);
    expect(keys('person-doc').some((k) => k.includes(':w4:'))).toBe(false); // باقي 10 أيام > 5
    const K = await kpis();
    expect([K['K-20'].values.stale, K['K-20'].values.staleDays, K['K-06'].values.warnPct]).toEqual([0, 10, 95]);
    expect((await get('/api/v1/reports/approvals')).staleDays).toBe(10);
    const fm = await newUser(t, admin, 'kp_r7_fm', 'financeManager');
    expect((await put({ approvalDays: 3 }, fm.token)).status).toBe(200);
    const au = await get(`/api/v1/reports/audit?source=data&entity=%24doc&q=settings&from=${today}&to=${today}`);
    expect((au.rows as R[]).every((x) => x.entityId === 'settings' && x.entityLabel === 'الإعدادات والقوائم')).toBe(true);
    expect((au.rows as R[]).some((x) => x.fields.includes('alertSupplierAgeDays') && x.username === 'admin')).toBe(true);
    expect((au.rows as R[]).some((x) => x.fields.includes('alertApprovalDays') && x.username === 'kp_r7_fm')).toBe(true);
    expect((await put({ budgetWarnPct: 90, supplierAgeDays: 90, approvalDays: 3, docSoonDays: 30 })).body.thresholds).toEqual({ budgetWarnPct: 90, supplierAgeDays: 90, approvalDays: 3, docSoonDays: 30, archiveSoonDays: 30, archiveLaterDays: 60, guaranteeSoonDays: 30, chequeSoonDays: 7, invoiceDueDays: 30 });
  });

  it('11.7 alerts permissions: a rule is available only when its source screens open; scope applies', async () => {
    const SRC: Record<string, string[][]> = {
      budget: [['/api/v1/projects', '/api/v1/project-cost']], 'supplier-age': [['/api/v1/supplier-invoices']], approval: [['/api/v1/approvals/inbox']],
      'project-steps': [['/api/v1/projects']], 'field-item': [['/api/v1/field-items']], 'stock-min': [['/api/v1/warehouses']], 'equip-doc': [['/api/v1/equipment']], 'cheque-due': [['/api/v1/cheques/pending?direction=in']],
    'invoice-due': [['/api/v1/supplier-invoices']], guarantee: [['/api/v1/client-guarantees']],
      'person-doc': [['/api/v1/workers'], ['/api/v1/supervisors'], ['/api/v1/drivers'], ['/api/v1/employees']], document: [['/api/v1/documents/expiry']],
    };
    for (const [name, role, extra] of [['kp_r7_wh', 'warehouse', {}], ['kp_r7_gl', 'glAccountant', {}], ['kp_r7_pm', 'projectManager', { projectScope: ['pC'] }], ['kp_r7_hr', 'hr', {}]] as [string, string, R][]) {
      const u = await newUser(t, admin, name, role, extra);
      const a = await get('/api/v1/alerts', u.token);
      for (const r of a.rules as R[]) {
        const any = (await Promise.all(SRC[r.id].map(async (grp) => (await Promise.all(grp.map(async (p) => (await raw(p, u.token)).status === 200))).every(Boolean)))).some(Boolean);
        expect([name, r.id, r.available]).toEqual([name, r.id, any]);
      }
      if (extra.projectScope) expect((a.rows as R[]).filter((x) => x.rule === 'budget' || x.rule === 'project-steps').every((x) => x.link.query.open === 'pC')).toBe(true);
    }
  });

  /** مصادر كل مؤشر: المؤشر بيظهر ⇔ كل شاشات مصدره بترد 200 */
  const SOURCES: Record<string, string[]> = {
    'K-01': ['/api/v1/projects'], 'K-02': ['/api/v1/projects'], 'K-03': ['/api/v1/projects'], 'K-04': ['/api/v1/projects'],
    'K-05': ['/api/v1/project-cost'], 'K-06': ['/api/v1/project-cost'], 'K-07': ['/api/v1/projects', '/api/v1/project-cost'], 'K-08': ['/api/v1/gl/reports/statements'],
    'K-09': ['/api/v1/supplier-payments/balances'], 'K-10': ['/api/v1/supplier-invoices'], 'K-11': ['/api/v1/supplier-invoices', '/api/v1/supplier-payments'],
    'K-12': ['/api/v1/warehouses'], 'K-13': ['/api/v1/workers', '/api/v1/dailies/list'], 'K-14': ['/api/v1/dues/table?tab=workers'],
    'K-15': ['/api/v1/equipment', '/api/v1/equipment/daily'], 'K-16': ['/api/v1/leaves'], 'K-17': ['/api/v1/field-items/report'], 'K-18': ['/api/v1/gl/treasuries'],
    'K-19': ['/api/v1/gl/reports/trial-balance', '/api/v1/gl/posting/reconciliation'], 'K-20': ['/api/v1/approvals/inbox'],
  };
  it('permissions: a KPI shows only when the user can open all of its source screens; project scope applies', async () => {
    for (const [name, role, extra] of [['kp_viewer', 'viewer', {}], ['kp_gl', 'glAccountant', {}], ['kp_pm', 'projectManager', { projectScope: ['pA'] }]] as [string, string, R][]) {
      const u = await newUser(t, admin, name, role, extra);
      const shown = Object.keys(await kpis('', u.token)).filter((k) => !['K-21', 'K-22'].includes(k));
      const expected: string[] = [];
      for (const [k, srcs] of Object.entries(SOURCES)) {
        const ok = (await Promise.all(srcs.map(async (p) => (await raw(p, u.token)).status === 200))).every(Boolean);
        const needsProjects = role !== 'admin' && extra.projectScope && ['K-05', 'K-06'].includes(k) && (await raw('/api/v1/projects', u.token)).status !== 200;
        if (ok && !needsProjects) expected.push(k);
      }
      expect([name, shown]).toEqual([name, expected]);
    }
    const pm = await newUser(t, admin, 'kp_pm2', 'projectManager', { projectScope: ['pA'] });
    const K = await kpis('', pm.token);
    if (K['K-01']) expect(K['K-01'].values).toEqual({ active: 1, total: 1 });
    if (K['K-07']) expect(K['K-07'].values.projects).toBe(1);
    expect((await raw('/api/v1/kpis?projectId=pC', pm.token)).status).toBe(404); // خارج نطاقه
  });
});
