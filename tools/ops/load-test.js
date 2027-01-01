#!/usr/bin/env node
'use strict';
/**
 * 12.5 (DEC-0152 د-2) — اختبار الحِمل: مستخدمين متزامنين بخليط شغل حقيقي (قراية 80%، وكتابة 20%) على سيرفر شغّال.
 *
 *   LOAD_TARGET_IS_REHEARSAL=yes LOAD_ADMIN_USER=admin LOAD_ADMIN_PASSWORD=... \
 *     node tools/ops/load-test.js --url http://127.0.0.1:3000 --users 20 --duration 600 --out <folder> [--seed x1|x10] [--label "..."]
 *
 * - **ممنوع على الإنتاج.** بيعمل مستخدمين وبيكتب مستندات تجريبية (فواتير ودفعات ويوميات وتحويلات وبنود موقع) باسم «اختبار الحِمل».
 *   عشان كده مابيشتغلش غير لو LOAD_TARGET_IS_REHEARSAL=yes: على نسخة البروفة أو قاعدة تجريبية بس. وبيعطّل مستخدميه في الآخر.
 * - --seed بيحط بيانات تجريبية بحجم الإنتاج (x1) أو 10 أضعاف (x10) على **قاعدة جديدة فاضية** (من المزامنة). على نسخة البروفة مش محتاجه: البيانات موجودة.
 * - كل مستخدم افتراضي بياخد دور (محاسب موردين، وموارد بشرية، وأمين مخزن، وسلامة، ومدير مالي، ومشاهد). القراية من الشاشات اللي دوره بيشوفها بس
 *   (بتتحدد أول التشغيل). بين كل عملية والتانية وقت تفكير (--think-ms، افتراضي 1000 ± 50%).
 * - المقاييس: p50 وp95 وp99 والأقصى لكل مجموعة (الشاشات، والحفظ، واللوحة، والتقارير) ولكل endpoint، والأخطاء، وعدد الطلبات في الثانية.
 *   الأهداف (د-2): الشاشات والحفظ p95 < 1 ثانية، واللوحة والتقارير p95 < 2 ثانية، والأخطاء 0%.
 * - المخرجات: load-<label>.json وload-<label>.md في --out (أعداد وأزمنة بس، من غير أي بيانات). Node 18+ من غير مكتبات.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 13.1: ممنوع على الإنتاج. الأداة بتكتب بيانات تجريبية، فالجهاز المتعلّم إنتاج بيرفضها (القياس الملزم E-07 قبل وضع العلامة، على قاعدة تجريبية)
if (fs.existsSync(process.env.PREFLIGHT_PRODUCTION_MARKER || '/etc/unified-erp/production') || process.env.ERP_PRODUCTION === '1') {
  console.error('✗ الجهاز ده متعلّم إنتاج: اختبار الحِمل ممنوع هنا (بيكتب بيانات تجريبية).');
  process.exit(2);
}
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => { if (x.startsWith('--')) a.push([x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']); return a; }, []));
const URL0 = (args.url || 'http://127.0.0.1:3000').replace(/\/$/, '');
const USERS = Number(args.users || 20);
const DURATION = Number(args.duration || 600) * 1000;
const THINK = Number(args['think-ms'] ?? 1000);
const WRITE_RATIO = Number(args['write-ratio'] ?? 0.2);
const OUT = args.out || path.join(os.tmpdir(), 'mb-load');
const LABEL = (args.label || `${USERS}u-${Math.round(DURATION / 1000)}s`).replace(/[^\w.-]+/g, '_');
const TARGET = { screen: 1000, save: 1000, dashboard: 2000, report: 2000 };

if (process.env.LOAD_TARGET_IS_REHEARSAL !== 'yes') {
  console.error('ممنوع: الأداة دي بتكتب بيانات تجريبية وبتعمل مستخدمين. شغّلها على نسخة البروفة أو قاعدة تجريبية بس، مع LOAD_TARGET_IS_REHEARSAL=yes. عمرها ما تتشغّل على الإنتاج.');
  process.exit(2);
}
const ADMIN = { user: process.env.LOAD_ADMIN_USER || 'admin', pass: process.env.LOAD_ADMIN_PASSWORD || '' };
if (!ADMIN.pass) { console.error('LOAD_ADMIN_PASSWORD مطلوب'); process.exit(2); }

const tag = Date.now().toString(36);
let seq = 0;
const key = () => `load-${tag}-${++seq}-${Math.random().toString(36).slice(2, 8)}`;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shift = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
const pad = (n, w = 4) => String(n).padStart(w, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(method, p, { token, body, headers = {} } = {}) {
  const t0 = performance.now();
  let status = 0, json = null;
  try {
    const r = await fetch(URL0 + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    status = r.status;
    const txt = await r.text();
    try { json = txt ? JSON.parse(txt) : null; } catch { json = null; }
  } catch (e) { status = 0; json = { message: String(e && e.message || e) }; }
  return { status, json, ms: performance.now() - t0 };
}
async function login(username, password) {
  const r = await http('POST', '/api/auth/login', { body: { username, password } });
  if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  return r.json.accessToken;
}
const must = (r, what) => { if (r.status < 200 || r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`); return r.json; };

// ---------------- البيانات التجريبية (--seed): نفس شكل اختبار الحجم في 11.8، ومقسومة على 10 للـ x1
const BASE_X10 = { projects: 300, workers: 1800, supervisors: 60, drivers: 40, employees: 150, attendance: 9000, suppliers: 200, invoices: 3000, payments: 1500, items: 400, movements: 4000, equipment: 80, equipmentDaily: 2400, expenses: 3000, leaves: 400 };
async function seed(admin, factor) {
  const N = Object.fromEntries(Object.entries(BASE_X10).map(([k, v]) => [k, Math.max(1, Math.round(v * factor / 10))]));
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const pName = (i) => `مشروع تجريبي ${pad(i)}`;
  const rows = [];
  for (let i = 0; i < N.projects; i++) rows.push(up('projects', `p${i}`, { code: `PRJ-${pad(i)}`, name: pName(i), status: i % 7 ? 'active' : 'completed', value: 100000 + i * 1000, budget: 50000 + (i % 13) * 4000, progress: i % 100, end: shift((i % 60) - 30) }));
  for (let i = 0; i < N.supervisors; i++) rows.push(up('supervisors', `s${i}`, { code: `SUP-${pad(i)}`, name: `مشرف تجريبي ${i}`, status: 'active', dailyWage: 400 }));
  for (let i = 0; i < N.workers; i++) rows.push(up('workers', `w${i}`, { code: `WRK-${pad(i)}`, name: `عامل تجريبي ${i}`, status: 'active', workerType: 'temporary', dailyWage: 200 + (i % 10) * 10, supervisorId: `s${i % N.supervisors}`, project: pName(i % N.projects) }));
  for (let i = 0; i < N.drivers; i++) rows.push(up('drivers', `d${i}`, { code: `DRV-${pad(i)}`, name: `سواق تجريبي ${i}`, status: 'active', dailyWage: 300 }));
  for (let i = 0; i < N.employees; i++) rows.push(up('employees', `m${i}`, { code: `EMP-${pad(i)}`, name: `موظف تجريبي ${i}`, status: 'active', salary: 6000 }));
  for (let i = 0; i < N.attendance; i++) { const w = i % N.workers; rows.push(up('workerAttendance', `a${i}`, { personType: 'worker', personId: `w${w}`, workerId: `w${w}`, date: shift(-(i % 60)), status: i % 11 ? 'present' : 'absent', days: i % 11 ? 1 : 0, dayWage: 250, project: pName(w % N.projects), deduction: 0 })); }
  for (let i = 0; i < N.suppliers; i++) rows.push(up('ledger.suppliers', `sp${i}`, { name: `مورد تجريبي ${i}` }));
  for (let i = 0; i < N.invoices; i++) rows.push(up('ledger.invoices', `i${i}`, { supplierId: `sp${i % N.suppliers}`, invoiceNo: `F-${pad(i, 5)}`, date: shift(-(i % 300)), project: pName(i % N.projects), totalInvoice: 1000 + (i % 50) * 100, netInvoice: 1000 + (i % 50) * 100, isReturn: false }));
  for (let i = 0; i < N.payments; i++) rows.push(up('ledger.payments', `y${i}`, { supplierId: `sp${i % N.suppliers}`, date: shift(-(i % 200)), amount: 500, direction: 'pay', invoiceId: `i${(i * 2) % N.invoices}` }));
  for (let i = 0; i < N.items; i++) rows.push(up('warehouses.items', `it${i}`, { code: `ITM-${pad(i)}`, name: `صنف تجريبي ${i}`, unit: 'قطعة', minQty: i % 3 ? 0 : 50 }));
  rows.push(up('warehouses.locations', 'l1', { name: 'المخزن الرئيسي' }), up('warehouses.locations', 'l2', { name: 'مخزن الموقع' }));
  for (let i = 0; i < N.movements; i++) rows.push(up('warehouses.movements', `MV-${pad(i, 5)}`, { type: 'in', itemId: `it${i % N.items}`, locationId: 'l1', qty: 5, date: shift(-(i % 120)) }));
  for (let i = 0; i < N.equipment; i++) rows.push(up('equipment', `e${i}`, { code: `EQ-${pad(i)}`, name: `معدة تجريبية ${i}`, status: i % 9 ? 'working' : 'maintenance', dailyCost: 1000 }));
  for (let i = 0; i < N.equipmentDaily; i++) rows.push(up('equipmentDaily', `ed${i}`, { equipmentId: `e${i % N.equipment}`, date: shift(-(i % 60)), project: pName(i % N.projects), kind: i % 5 ? 'work' : 'idle', hours: i % 5 ? 8 : 0, days: 1 }));
  for (let i = 0; i < N.expenses; i++) rows.push(up('expenses', `x${i}`, { date: shift(-(i % 90)), project: pName(i % N.projects), amount: 300 + (i % 20) * 50, type: 'نثريات', notes: '' }));
  for (let i = 0; i < N.leaves; i++) rows.push(up('leaves', `lv${i}`, { personKind: 'worker', personId: `w${i % N.workers}`, type: 'annual', status: i % 4 ? 'approved' : 'pending', from: shift((i % 40) - 20), to: shift((i % 40) - 18) }));
  const t0 = Date.now();
  for (let k = 0; k < rows.length; k += 2500) must(await http('POST', '/api/sync', { token: admin, body: { changes: rows.slice(k, k + 2500) } }), `seed ${k}`);
  return { counts: N, records: rows.length, ms: Date.now() - t0 };
}

// ---------------- التجهيز: مشروع ومورد وعامل ومخزنين برصيد كبير ومستخدمين بأدوار
const PERSONAS = [
  { key: 'accountant', role: 'ledgerAccountant', writes: ['invoice', 'payment'] },
  { key: 'hr', role: 'hr', writes: ['daily'] },
  { key: 'keeper', role: 'warehouse', writes: ['transfer'] },
  { key: 'safety', role: 'safetyQuality', writes: ['fieldItem'] },
  { key: 'finance', role: 'financeManager', writes: [] },
  { key: 'viewer', role: 'viewer', writes: [] },
];
async function setup(admin) {
  const project = { id: `load-p-${tag}`, name: `مشروع اختبار الحِمل ${tag}` };
  must(await http('POST', '/api/sync', { token: admin, body: { changes: [
    { collection: 'projects', id: project.id, op: 'upsert', baseRev: 0, set: { id: project.id, name: project.name, code: `LOAD-${tag}`, status: 'active' } },
  ] } }), 'project');
  const supplier = must(await http('POST', '/api/v1/suppliers', { token: admin, body: { name: `مورد اختبار الحِمل ${tag}` } }), 'supplier');
  const workers = [];
  for (let i = 0; i < 5; i++) workers.push(must(await http('POST', '/api/v1/workers', { token: admin, headers: { 'idempotency-key': key() }, body: { workerType: 'temporary', name: `عامل اختبار الحِمل ${tag} ${i}`, dailyWage: '250' } }), 'worker'));
  const W = '/api/v1/warehouses';
  const item = must(await http('POST', `${W}/items`, { token: admin, body: { name: `صنف اختبار الحِمل ${tag}` } }), 'item');
  const l1 = must(await http('POST', `${W}/locations`, { token: admin, body: { name: `مخزن الحِمل أ ${tag}` } }), 'loc1');
  const l2 = must(await http('POST', `${W}/locations`, { token: admin, body: { name: `مخزن الحِمل ب ${tag}` } }), 'loc2');
  must(await http('POST', '/api/sync', { token: admin, body: { changes: [{ collection: 'warehouses.movements', id: `load-rcv-${tag}`, op: 'upsert', baseRev: 0, set: { id: `load-rcv-${tag}`, type: 'in', itemId: item.id, qty: 1000000, locationId: l1.id, unitCost: 1 } }] } }), 'receipt');
  const users = [];
  for (let i = 0; i < USERS; i++) {
    const p = PERSONAS[i % PERSONAS.length];
    const username = `load_${tag}_${i}`;
    const password = `Load#${crypto.randomBytes(12).toString('base64url')}#9a`;
    const body = { username, password, role: p.role, name: `مستخدم حِمل ${i}` };
    if (p.role === 'safetyQuality' || p.role === 'projectManager') body.projectScope = [project.id];
    const u = must(await http('POST', '/api/users', { token: admin, body }), `user ${username}`);
    users.push({ ...p, id: u.id, username, password, token: await login(username, password) });
  }
  return { project, supplier, workers, item, l1, l2, users };
}

// ---------------- خليط القراية (زي الشاشات) — كل مستخدم بيقرا اللي دوره بيشوفه بس
const READS = [
  ['screen', 'projects', '/api/v1/projects'], ['screen', 'workers', '/api/v1/workers'], ['screen', 'dailies.grid', () => `/api/v1/dailies/grid?tab=workers&from=${today.slice(0, 8)}01&to=${today}`],
  ['screen', 'dailies.list', () => `/api/v1/dailies/list?from=${shift(-6)}&to=${today}`], ['screen', 'dues.month', '/api/v1/dues/month'], ['screen', 'open-items.payable', '/api/v1/gl/open-items?side=payable'], ['screen', 'open-items.receivable', '/api/v1/gl/open-items?side=receivable'], ['screen', 'employees', '/api/v1/employees'],
  ['screen', 'leaves', '/api/v1/leaves'], ['screen', 'suppliers', '/api/v1/suppliers'], ['screen', 'supplier-invoices', '/api/v1/supplier-invoices'], ['screen', 'payments-log', '/api/v1/gl/payments-log'],
  ['screen', 'warehouses', '/api/v1/warehouses'], ['screen', 'stock-adjustments', '/api/v1/stock/adjustments'], ['screen', 'equipment', '/api/v1/equipment'], ['screen', 'equipment.daily', '/api/v1/equipment/daily'],
  ['screen', 'costs', '/api/v1/costs/table'], ['screen', 'field-items', '/api/v1/field-items'], ['screen', 'approvals.inbox', '/api/v1/approvals/inbox'], ['screen', 'notifications', '/api/v1/notifications'],
  ['dashboard', 'dashboard', 'DASHBOARD'],
  ['report', 'reports.projects', '/api/v1/reports/projects'], ['report', 'reports.suppliers', '/api/v1/reports/suppliers'], ['report', 'reports.warehouses', '/api/v1/reports/warehouses'],
  ['report', 'reports.labor', '/api/v1/reports/labor'], ['report', 'reports.equipment', '/api/v1/reports/equipment'], ['report', 'reports.finance', '/api/v1/reports/finance'],
  ['report', 'project-cost', '/api/v1/project-cost/by-project'], ['report', 'supplier-balances', '/api/v1/supplier-payments/balances'],
];
const urlOf = (u) => (typeof u === 'function' ? u() : u);
/** اللوحة زي الشاشة: 4 طلبات بالتوازي بمعرّف تحميل واحد، وبتتقاس كعملية واحدة */
async function dashboard(token) {
  const h = { 'x-load-id': key() };
  const t0 = performance.now();
  const rs = await Promise.all(['/api/v1/kpis', '/api/v1/reports/finance', '/api/v1/reports/approvals', '/api/v1/alerts'].map((p) => http('GET', p, { token, headers: h })));
  const bad = rs.find((r) => r.status !== 200);
  return { status: bad ? bad.status : 200, ms: performance.now() - t0, json: bad ? bad.json : null };
}

// ---------------- الكتابة (20%) — مستندات تجريبية باسم «اختبار الحِمل»
let dayOffset = 0;
function writer(ctx, kind, token) {
  const k = { 'idempotency-key': key() };
  switch (kind) {
    case 'invoice': return http('POST', '/api/v1/supplier-invoices', { token, headers: k, body: { supplierId: ctx.supplier.id, invoiceNo: `LOAD-${tag}-${++seq}`, date: today, isReturn: false, baseValue: '100', project: ctx.project.name } });
    case 'payment': return http('POST', '/api/v1/supplier-payments', { token, headers: k, body: { supplierId: ctx.supplier.id, date: today, direction: 'pay', amount: '1', general: true, advance: true, notes: 'اختبار الحِمل' } });
    case 'daily': { const w = ctx.workers[seq % ctx.workers.length]; return http('POST', '/api/v1/dailies', { token, headers: k, body: { personType: 'worker', personId: w.id, date: shift(-(++dayOffset)), days: '1', project: ctx.project.name } }); }
    case 'transfer': return http('POST', '/api/v1/warehouses/transfers', { token, headers: k, body: { itemId: ctx.item.id, fromLocationId: ctx.l1.id, toLocationId: ctx.l2.id, qty: '1' } });
    case 'fieldItem': return http('POST', '/api/v1/field-items', { token, headers: k, body: { projectId: ctx.project.id, date: today, kind: 'obs', title: `ملاحظة اختبار الحِمل ${++seq}` } });
    default: throw new Error(kind);
  }
}

// ---------------- المقاييس
const samples = [];
const errors = {};
function record(group, name, r) {
  samples.push({ group, name, ms: r.ms, ok: r.status >= 200 && r.status < 300 });
  if (!(r.status >= 200 && r.status < 300)) { const k = `${name} → ${r.status} ${String(r.json && (r.json.code || r.json.message) || '').slice(0, 80)}`; errors[k] = (errors[k] || 0) + 1; }
}
function pct(xs, p) { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]); }
function stats(list) {
  const ms = list.map((x) => x.ms);
  return { n: list.length, errors: list.filter((x) => !x.ok).length, p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99), max: ms.length ? Math.round(Math.max(...ms)) : null };
}

async function vu(ctx, u, until) {
  const reads = u.reads;
  while (Date.now() < until) {
    if (u.writes.length && Math.random() < ctx.writeP) {
      const kind = u.writes[Math.floor(Math.random() * u.writes.length)];
      let r = await writer(ctx, kind, u.token);
      if (r.status === 401) { u.token = await login(u.username, u.password); r = await writer(ctx, kind, u.token); }
      record('save', `save.${kind}`, r);
    } else if (reads.length) {
      const [group, name, url] = reads[Math.floor(Math.random() * reads.length)];
      let r = url === 'DASHBOARD' ? await dashboard(u.token) : await http('GET', urlOf(url), { token: u.token });
      if (r.status === 401) { u.token = await login(u.username, u.password); r = url === 'DASHBOARD' ? await dashboard(u.token) : await http('GET', urlOf(url), { token: u.token }); }
      record(group, name, r);
    }
    if (THINK > 0) await sleep(THINK * (0.5 + Math.random()));
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const health = await http('GET', '/api/health');
  if (health.status !== 200) throw new Error(`السيرفر مش شغّال: ${health.status}`);
  const admin = await login(ADMIN.user, ADMIN.pass);
  const seeded = args.seed ? await seed(admin, args.seed === 'x10' ? 10 : 1) : null;
  if (seeded) console.log(`seed ${args.seed}: ${seeded.records} سجل في ${seeded.ms} ms`);
  const ctx = await setup(admin);
  // نسبة الكتابة على مستوى الكل: الأدوار اللي مابتكتبش (المدير المالي والمشاهد) بتقرا بس، فاللي بيكتبوا نسبتهم أعلى عشان المجموع يطلع WRITE_RATIO
  ctx.writeP = Math.min(1, WRITE_RATIO * ctx.users.length / Math.max(1, ctx.users.filter((u) => u.writes.length).length));
  // القراية المسموحة لكل دور (أول التشغيل): أي حاجة غير 200 بتتشال من خليط الدور ده
  const allowed = {};
  for (const u of ctx.users) {
    if (!allowed[u.key]) {
      allowed[u.key] = [];
      for (const r of READS) { const x = r[2] === 'DASHBOARD' ? await dashboard(u.token) : await http('GET', urlOf(r[2]), { token: u.token }); if (x.status === 200) allowed[u.key].push(r); }
    }
    u.reads = allowed[u.key];
  }
  const readsByRole = Object.fromEntries(Object.entries(allowed).map(([k, v]) => [k, v.length]));
  // تسخين قصير (مابيتحسبش)
  await Promise.all(ctx.users.map((u) => Promise.all(u.reads.slice(0, 3).map((r) => (r[2] === 'DASHBOARD' ? dashboard(u.token) : http('GET', urlOf(r[2]), { token: u.token }))))));
  const counts = {};
  for (const r of ['projects', 'workers', 'supplier-invoices', 'warehouses']) {
    const x = await http('GET', `/api/v1/${r}`, { token: admin });
    counts[r] = Array.isArray(x.json?.rows) ? x.json.rows.length : Array.isArray(x.json?.items) ? x.json.items.length : null;
  }
  console.log(`بدأ: ${USERS} مستخدم لمدة ${DURATION / 1000} ثانية على ${URL0}`);
  const t0 = Date.now();
  await Promise.all(ctx.users.map((u) => vu(ctx, u, t0 + DURATION)));
  const elapsed = (Date.now() - t0) / 1000;
  for (const u of ctx.users) await http('PATCH', `/api/users/${u.id}`, { token: admin, body: { active: false } }); // تنظيف: المستخدمين بيتعطّلوا

  const groups = {};
  for (const g of Object.keys(TARGET)) groups[g] = { ...stats(samples.filter((s) => s.group === g)), targetP95: TARGET[g] };
  for (const g of Object.values(groups)) g.pass = g.n === 0 || (g.p95 <= g.targetP95);
  const endpoints = {};
  for (const name of [...new Set(samples.map((s) => s.name))].sort()) endpoints[name] = stats(samples.filter((s) => s.name === name));
  const total = stats(samples);
  const result = {
    label: LABEL, at: new Date().toISOString(), target: URL0, users: USERS, durationSec: Math.round(elapsed), thinkMs: THINK, writeRatio: WRITE_RATIO,
    machine: { host: os.hostname().replace(/./g, (c, i) => (i < 3 ? c : '*')), platform: `${os.type()} ${os.release()}`, cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memGb: Math.round(os.totalmem() / 2 ** 30), node: process.version },
    seed: seeded ? { size: args.seed, records: seeded.records, counts: seeded.counts } : null, visibleCounts: counts, readsByRole, readsTotal: READS.length,
    totals: { ...total, rps: Math.round((total.n / elapsed) * 10) / 10, errorRate: total.n ? Math.round((total.errors / total.n) * 10000) / 100 : 0, writes: samples.filter((s) => s.group === 'save').length },
    groups, endpoints, errors,
    pass: Object.values(groups).every((g) => g.pass) && total.errors === 0,
  };
  const base = path.join(OUT, `load-${LABEL}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify(result, null, 2));
  const md = [
    `# اختبار الحِمل: ${LABEL}`, '',
    `- **الوقت:** ${result.at} · **السيرفر:** ${URL0} · **المستخدمين:** ${USERS} · **المدة:** ${result.durationSec} ثانية · **وقت التفكير:** ${THINK} ms ± 50% · **الكتابة:** ${Math.round(WRITE_RATIO * 100)}%`,
    `- **الجهاز اللي شغّل الأداة:** ${result.machine.platform}، ${result.machine.cpus} CPU (${result.machine.cpuModel})، ${result.machine.memGb} GB، Node ${result.machine.node}`,
    `- **الحجم:** ${seeded ? `${args.seed} (${seeded.records} سجل تجريبي)` : 'البيانات الموجودة'} · المرئي: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join('، ')}`,
    `- **الأدوار:** ${PERSONAS.map((p) => `${p.key} (${readsByRole[p.key] ?? 0} من ${READS.length} شاشة${p.writes.length ? `، بيكتب: ${p.writes.join(' و')}` : ''})`).join('، ')}`,
    `- **الإجمالي:** ${total.n} طلب (${result.totals.rps}/ثانية)، منهم ${result.totals.writes} كتابة · **الأخطاء:** ${total.errors} (${result.totals.errorRate}%) · **النتيجة:** ${result.pass ? '✅ ناجح' : '❌ مش ناجح'}`, '',
    '| المجموعة | الطلبات | الأخطاء | p50 | p95 | p99 | الأقصى | الهدف p95 | النتيجة |', '|---|---|---|---|---|---|---|---|---|',
    ...Object.entries(groups).map(([g, s]) => `| ${g} | ${s.n} | ${s.errors} | ${s.p50 ?? '-'} | ${s.p95 ?? '-'} | ${s.p99 ?? '-'} | ${s.max ?? '-'} | < ${s.targetP95} | ${s.pass ? '✅' : '❌'} |`), '',
    '| الـ endpoint | الطلبات | الأخطاء | p50 | p95 | الأقصى |', '|---|---|---|---|---|---|',
    ...Object.entries(endpoints).map(([n, s]) => `| ${n} | ${s.n} | ${s.errors} | ${s.p50} | ${s.p95} | ${s.max} |`),
    ...(Object.keys(errors).length ? ['', '## الأخطاء', ...Object.entries(errors).map(([k, v]) => `- ${k}: ${v}`)] : []), '',
  ].join('\n');
  fs.writeFileSync(`${base}.md`, md);
  console.log(md);
  process.exit(result.pass ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(3); });
