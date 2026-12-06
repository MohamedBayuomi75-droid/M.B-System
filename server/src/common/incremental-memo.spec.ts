/**
 * 12.5ج (D-0025): الحسابات المحفوظة **بين نسخ البيانات** (ملخص تكلفة المشروع، وصفوف المستحقات، وأرقام المشرف، والاستحقاق الشهري) لازم تطلع
 * بالظبط زي الحساب المباشر بعد أي تغيير. الاختبار بيعمل بيانات تجريبية، وبعدين 300 خطوة عشوائية (إضافة وتعديل وحذف في كل المجموعات،
 * وتغيير الإعدادات)، وبعد كل خطوة بيقارن كل الملخصات والصفوف بالحساب المباشر (من غير أي حفظ).
 * زي الكاش بالظبط: الصف اللي ماتغيرش بيفضل نفس الكائن، واللي اتغير كائن جديد، وكل نسخة مصفوفات جديدة.
 */
import { compNames, CostCtx, legacySummary, newSummary, summaryDirect } from '../costs/cost-rules';
import { flagsOf } from '../dailies/dailies-rules';
import { Ctx, duesDirect, employeeRow, equipmentRow, laborRow, supervisorStatement } from '../dues/dues-rules';
import { accrualDirect, accrualOf } from '../gl/accruals';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let seed = 20261206;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) / 32768; };
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const date = () => `2026-0${int(1, 3)}-${String(int(1, 28)).padStart(2, '0')}`;
const PROJECTS = ['P1', 'P2', 'P3', 'حر'];
let n = 0;
const nid = (p: string) => `${p}${++n}`;

const W = ['w1', 'w2', 'w3', 'w4'], S = ['s1', 's2'], D = ['d1', 'd2'], E = ['e1', 'e2'], Q = ['q1', 'q2'], I = ['i1', 'i2'], SUP = ['sp1', 'sp2'];
/** معرّفات ممكن تتضاف أو تتشال من قوايم الأشخاص (والـ x في أكتر من قايمة) — عشان نوع صاحب اليومية (attType) يتغير */
const POOL: Record<string, string[]> = { workers: ['w5', 'x1', 'x2'], drivers: ['d3', 'x1'], supervisors: ['s3', 'x2'], employees: ['e3'], equipment: ['q3'] };
const gen: Record<string, (id: string) => J> = {
  projects: (id) => ({ id, name: pick(PROJECTS.slice(0, 3)), budget: pick([0, 5000, 20000]) }),
  workers: (id) => ({ id, name: `عامل ${id}`, dailyWage: pick([0, 150, 200, '250']), supervisorId: pick([...S, '']) }),
  supervisors: (id) => ({ id, name: `مشرف ${id}`, dailyWage: pick([300, 350]) }),
  drivers: (id) => ({ id, name: `سواق ${id}`, dailyWage: pick([180, 220]), status: pick(['active', 'inactive']) }),
  employees: (id) => ({ id, name: `موظف ${id}`, salary: pick([0, 6000, 9000]), hireDate: pick(['', '2026-01-15']) }),
  equipment: (id) => ({ id, name: `معدة ${id}`, dailyCost: pick([0, 800]), hourlyCost: pick([0, 100]), supervisorId: pick([...S, '']), fuelPrice: pick(['', 12]) }),
  items: (id) => ({ id, name: `صنف ${id}`, avgCost: pick([0, 10, 12.5]), lastCost: pick([0, 11]) }),
  suppliers: (id) => ({ id, name: `مورد ${id}` }),
  att: () => {
    const k = pick(['worker', 'worker', 'supervisor', 'driver', 'x']);
    const pid = k === 'worker' ? pick([...W, 'w-orphan']) : k === 'supervisor' ? pick(S) : k === 'driver' ? pick(D) : pick([...W, ...D, 'x1', 'x2', 'w5']);
    const base: J = k === 'worker' ? (rnd() < 0.5 ? { workerId: pid } : { personId: pid, personType: 'worker' }) : k === 'x' ? { personId: pid } : { personId: pid, personType: k };
    return { ...base, date: date(), project: pick(PROJECTS), status: pick(['present', 'present', 'half', 'absent', 'غريب']), days: pick([undefined, 1, 0.5, 2]), dayWage: pick([undefined, undefined, 210]), deduction: pick([0, 0, 20]), reviewDecision: pick([undefined, undefined, 'count', 'void']) };
  },
  eqDaily: () => ({ equipmentId: pick([...Q, 'q-x']), date: date(), project: pick(PROJECTS), days: pick([0, 1, 2]), hours: pick([0, 4]), kind: pick(['work', 'idle', 'move']), cost: pick([undefined, undefined, 500]), moveCost: pick([0, 300]), fuelLiters: pick([0, 20]) }),
  fuelLogs: () => ({ project: pick(PROJECTS), date: date(), cost: pick([100, '250']) }),
  equipmentLogs: () => ({ project: pick(PROJECTS), date: date(), cost: pick([400, 90]) }),
  projectDaily: () => ({ project: pick(PROJECTS), date: date(), laborCost: pick([0, 500]), equipCost: pick([0, 300]), fuelCost: pick([0, 50]) }),
  expenses: () => ({ project: pick(PROJECTS), date: date(), amount: pick([100, 75]), lines: pick([undefined, [{ amount: 40 }, { amount: 35 }]]), personId: pick([...W, ...E, ...Q, '']), personKind: pick(['worker', 'employee', 'equipment', 'supervisor', '']) }),
  costs: () => ({ project: pick(PROJECTS), date: date(), amount: pick([60, 120]), personId: pick([...W, ...S, ...E, ...Q]), personKind: pick(['worker', 'supervisor', 'employee', 'equipment']) }),
  invoices: () => ({ project: pick(PROJECTS), date: date(), supplierId: pick(SUP), totalInvoice: pick([1000, 1500]), netInvoice: pick([undefined, 900]), isReturn: rnd() < 0.2, cancelled: rnd() < 0.15 }),
  movements: () => ({ type: pick(['in', 'out', 'adjust_in']), project: pick(PROJECTS), date: date(), itemId: pick([...I, 'i-x']), qty: pick([1, 3]), unitCost: pick([undefined, 9]), supplierInvoiceId: '' }),
  pays: () => ({ ...pick([{ workerId: pick(W) }, ...(['worker', 'supervisor', 'driver', 'employee', 'equipment'] as const).map((t) => ({ personType: t, personId: pick({ worker: W, supervisor: S, driver: D, employee: E, equipment: Q }[t]) }))]), type: pick(['pay', 'pay', 'penalty', 'bonus', 'allowance']), amount: pick([100, 250]), date: date(), status: pick([undefined, 'accrued', 'paid']) }),
  empAtt: () => ({ employeeId: pick(E), date: date(), status: pick(['present', 'absent', 'half']) }),
  empPens: () => ({ employeeId: pick(E), date: date(), amount: pick([50, 80]) }),
  payroll: () => ({ employeeId: pick(E), year: 2026, month: pick([1, 2]), netSalary: pick([0, 5000]) }),
  supExpenses: () => ({ supervisorId: pick(S), date: date(), amount: pick([30, 70]) }),
};
const FIXED: Record<string, string[]> = { workers: W, supervisors: S, drivers: D, employees: E, equipment: Q, items: I, suppliers: SUP };
const COLLS = Object.keys(gen);
const make = (coll: string, id = nid(coll.slice(0, 2))): J => {
  const r: J = { ...gen[coll](id), id };
  if (coll === 'movements' && r.type !== 'out' && rnd() < 0.7) r.supplierInvoiceId = pick(state.invoices.map((x) => x.id).concat('inv-x'));
  return Object.freeze(r);
};
const state: Record<string, J[]> = {};

function costCtx(st: Record<string, J[]>, idle: number): CostCtx {
  const people = { worker: st.workers, supervisor: st.supervisors, driver: st.drivers };
  return { projects: st.projects, people, employees: st.employees, equipment: st.equipment, att: st.att, flags: flagsOf(st.att, people), eqDaily: st.eqDaily, fuelLogs: st.fuelLogs, equipmentLogs: st.equipmentLogs,
    projectDaily: st.projectDaily, expenses: st.expenses, costs: st.costs, invoices: st.invoices, suppliers: st.suppliers, movements: st.movements, items: st.items, clientInvoices: [], idlePercent: idle };
}
function duesCtx(st: Record<string, J[]>, settings: J, idle: number): Ctx {
  const people = { worker: st.workers, supervisor: st.supervisors, driver: st.drivers, employee: st.employees, equipment: st.equipment };
  return { people, att: st.att, empAtt: st.empAtt, pays: st.pays, empPens: st.empPens, costs: st.costs, expenses: st.expenses, supExpenses: st.supExpenses, eqDaily: st.eqDaily, payroll: st.payroll,
    settings, departments: [], idlePercent: idle, flags: flagsOf(st.att, { worker: st.workers, supervisor: st.supervisors, driver: st.drivers }) };
}
const js = (v: unknown) => JSON.stringify(v, (_k, x) => (x instanceof Map ? [...x.entries()] : x));
const PERIODS: [string | undefined, string | undefined][] = [[undefined, undefined], ['2026-01-01', '2026-01-31'], [undefined, '2026-02-15'], ['2026-02-01', undefined]];

function check(st: Record<string, J[]>, settings: J, idle: number, step: number) {
  const c = costCtx(st, idle);
  for (const name of [...compNames(c), 'مش موجود']) for (const [F, T] of PERIODS) {
    expect([step, name, F, T, js(newSummary(c, name, F, T))]).toEqual([step, name, F, T, js(summaryDirect.newSummary(c, name, F, T))]);
    expect([step, name, F, T, js(legacySummary(c, name, F, T))]).toEqual([step, name, F, T, js(summaryDirect.legacySummary(c, name, F, T))]);
  }
  const d = duesCtx({ ...st, att: st.att }, settings, idle);
  for (const [F, T] of PERIODS) {
    for (const p of d.people.worker) expect([step, p.id, js(laborRow(d, 'worker', p, F, T))]).toEqual([step, p.id, js(duesDirect.laborRow(d, 'worker', p, F, T))]);
    for (const p of d.people.driver) expect([step, p.id, js(laborRow(d, 'driver', p, F, T))]).toEqual([step, p.id, js(duesDirect.laborRow(d, 'driver', p, F, T))]);
    for (const p of d.people.employee) expect([step, p.id, js(employeeRow(d, p, F, T))]).toEqual([step, p.id, js(duesDirect.employeeRow(d, p, F, T))]);
    for (const p of d.people.equipment) expect([step, p.id, js(equipmentRow(d, p, F, T))]).toEqual([step, p.id, js(duesDirect.equipmentRow(d, p, F, T))]);
    for (const p of d.people.supervisor) {
      expect([step, p.id, js(supervisorStatement(d, p, F, T, true))]).toEqual([step, p.id, js(duesDirect.supervisorStatement(d, p, F, T, true))]);
      expect([step, p.id, js(supervisorStatement(d, p, F, T))]).toEqual([step, p.id, js(duesDirect.supervisorStatement(d, p, F, T))]);
    }
  }
  for (const [kind, list] of [['worker', d.people.worker], ['driver', d.people.driver], ['supervisor', d.people.supervisor], ['employee', d.people.employee], ['equipment', d.people.equipment]] as const)
    for (const p of list) for (const [m, to] of [['2026-01', '2026-01-31'], ['2026-02', '2026-02-20']])
      expect([step, kind, p.id, m, js(accrualOf(d, kind, p, m, to))]).toEqual([step, kind, p.id, m, js(accrualDirect(d, kind, p, m, to))]);
}

describe('12.5ج: الحفظ بين نسخ البيانات = الحساب المباشر', () => {
  it('300 خطوة عشوائية (إضافة وتعديل وحذف وإعدادات) — كل الملخصات والصفوف والاستحقاقات مطابقة', () => {
    for (const coll of COLLS) state[coll] = FIXED[coll] ? FIXED[coll].map((id) => make(coll, id)) : Array.from({ length: coll === 'projects' ? 3 : 8 }, () => make(coll));
    let settings: J = Object.freeze({ employeeSalaryMode: 'fixed', workDaysPerMonth: 26 }), idle = 50;
    check(state, settings, idle, 0);
    for (let step = 1; step <= 300; step++) {
      const r = rnd();
      if (r < 0.06) settings = Object.freeze({ employeeSalaryMode: pick(['fixed', 'deductAbsence']), workDaysPerMonth: pick([26, 30]), other: step }); // مستند جديد (أحيانًا بنفس القيم)
      else if (r < 0.1) idle = pick([50, 30]);
      else {
        const coll = pick(COLLS), xs = state[coll].slice(), op = rnd();
        const free = (POOL[coll] || []).filter((id) => !xs.some((x) => x.id === id));
        if (POOL[coll] && op >= 0.6) { // شخص بيتضاف أو بيتشال (من المعرّفات الإضافية بس)
          const extra = xs.findIndex((x) => POOL[coll].includes(x.id));
          if (free.length && (op < 0.8 || extra < 0)) xs.push(make(coll, pick(free))); else if (extra >= 0) xs.splice(extra, 1);
        } else if (FIXED[coll] || (op < 0.5 && xs.length)) { const i = Math.floor(rnd() * xs.length); xs[i] = make(coll, xs[i].id); } // تعديل (كائن جديد بنفس الـ id)
        else if (op < 0.75 && xs.length > 1) xs.splice(Math.floor(rnd() * xs.length), 1); // حذف
        else xs.splice(Math.floor(rnd() * (xs.length + 1)), 0, make(coll)); // إضافة (في أي مكان)
        state[coll] = xs;
      }
      check(state, settings, idle, step);
    }
  });
});

describe('12.5ج: سيناريوهات محددة لكل مدخل محفوظ', () => {
  const base = (): Record<string, J[]> => Object.fromEntries(COLLS.map((c) => [c, [] as J[]]));
  const f = (x: J) => Object.freeze(x);
  const settings = Object.freeze({ employeeSalaryMode: 'fixed', workDaysPerMonth: 26 });
  it('تكلفة الصنف بتتغير ← تكلفة صرف المخزن في المشروع بتتغير', () => {
    const st = base();
    st.projects = [f({ id: 'p1', name: 'P1' })]; st.items = [f({ id: 'i1', avgCost: 10 })];
    st.movements = [f({ id: 'm1', type: 'out', project: 'P1', date: '2026-01-05', itemId: 'i1', qty: 2 })];
    check(st, settings, 50, 1);
    st.items = [f({ id: 'i1', avgCost: 15 })];
    check(st, settings, 50, 2);
  });
  it('فاتورة بتتخزّن (حركة إضافة مربوطة بيها في مشروع تاني) ← بتخرج من تكلفة مشروعها', () => {
    const st = base();
    st.projects = [f({ id: 'p1', name: 'P1' })];
    st.invoices = [f({ id: 'inv1', project: 'P1', date: '2026-01-05', supplierId: 'sp1', totalInvoice: 1000 })];
    check(st, settings, 50, 1);
    st.movements = [f({ id: 'm1', type: 'in', project: 'P2', date: '2026-01-06', itemId: 'i1', qty: 2, supplierInvoiceId: 'inv1' })];
    check(st, settings, 50, 2);
  });
  it('نوع صاحب اليومية بيتغير (اتشال من العمال وموجود في السواقين) ← صف السواق بيتغير', () => {
    const st = base();
    st.workers = [f({ id: 'x1', name: 'أ', dailyWage: 200 })]; st.drivers = [f({ id: 'x1', name: 'أ', dailyWage: 300 })];
    st.att = [f({ id: 'a1', personId: 'x1', date: '2026-01-05', project: 'P1', status: 'present' })];
    check(st, settings, 50, 1);
    st.workers = [];
    check(st, settings, 50, 2);
  });
  it('صرف لمعدة تبع المشرف ← أرقام المشرف بتتغير', () => {
    const st = base();
    st.supervisors = [f({ id: 's1', name: 'م', dailyWage: 300 })]; st.equipment = [f({ id: 'q1', name: 'ل', dailyCost: 800, supervisorId: 's1' })];
    st.pays = [f({ id: 'py1', personType: 'equipment', personId: 'q1', type: 'pay', amount: 100, date: '2026-01-05' })];
    check(st, settings, 50, 1);
    st.pays = [f({ id: 'py1', personType: 'equipment', personId: 'q1', type: 'pay', amount: 250, date: '2026-01-05' })];
    check(st, settings, 50, 2);
  });
  it('مصروف مشرف قديم (supervisorExpenses) ← أرقام المشرف بتتغير', () => {
    const st = base();
    st.supervisors = [f({ id: 's1', name: 'م', dailyWage: 300 })];
    st.supExpenses = [f({ id: 'se1', supervisorId: 's1', date: '2026-01-05', amount: 30 })];
    check(st, settings, 50, 1);
    st.supExpenses = [f({ id: 'se1', supervisorId: 's1', date: '2026-01-05', amount: 90 })];
    check(st, settings, 50, 2);
  });
});
