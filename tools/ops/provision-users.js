#!/usr/bin/env node
/* eslint-disable no-console */
// تجهيز حسابات المستخدمين من قايمة: خطة v1.4.5، المرحلة 13، الحزمة 13.3 (DEC-0155).
//
// بيقرا قايمة CSV **برّه المستودع** وبيعمل الحسابات من الـ API بحساب مدير النظام، فكل إنشاء بيتسجّل في سجل التدقيق.
//
//   MB_URL=https://erp.company.local MB_TOKEN=<توكن مدير النظام> \
//     node tools/ops/provision-users.js <users.csv> [--execute --out <مجلد برّه المستودع>]
//
//   - الافتراضي **تجربة**: مفيش أي حفظ. بيطلّع لكل سطر «هيتعمل» أو «موجود» أو «غلط» والسبب، والعدد لكل دور.
//   - `--execute`: بيعمل الحسابات اللي حالتها «هيتعمل» بس. بيرفض يبدأ لو فيه أي سطر غلط (صلّح القايمة الأول).
//     كل حساب بكلمة سر مؤقتة عشوائية، وتغييرها إجباري أول دخول. لو اتقطع في النص، شغّله تاني: اللي اتعمل بيظهر «موجود» (ق-3).
//   - كلمات السر المؤقتة بتتكتب في ملف جوّه `--out` بصلاحية قراية لصاحبه بس (600)، ومش بتتطبع على الشاشة (ق-2).
//     سلّم كل واحد كلمته بإيدك، وبعدين **امسح الملف**.
//
// القايمة (UTF-8، أول سطر عناوين):
//   username,name,role,projects
//   ahmed.ali,أحمد علي,financeManager,
//   site.pm,مهندس الموقع,projectManager,PRJ-001|PRJ-002
//   - role: مفتاح الدور زي ما هو في شاشة المستخدمين (admin, hr, viewer, payroll, financeManager, projectManager, …).
//   - projects: كود المشروع أو اسمه أو معرّفه، مفصولين بـ | . مطلوب لمدير المشروع والسلامة والجودة، وممنوع لغيرهم.
//   - دور «custom» مش مسموح هنا: صلاحياته بتتحدد من الشاشة.
//
// الخروج: 0 = تمام، 1 = فيه سطور غلط (أو فشل إنشاء)، 2 = خطأ في التشغيل.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REPO = path.resolve(__dirname, '../..');
const USERNAME_RE = /^[\p{L}\p{N}._@-]{3,64}$/u;
const SCOPED_ROLES = ['projectManager', 'safetyQuality'];
const PW_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const PW_SYMBOLS = '#@%+=!';

function insideRepo(p) {
  const real = (x) => { try { return fs.realpathSync(x); } catch { return path.resolve(x); } };
  const rel = path.relative(real(REPO), path.join(real(path.dirname(path.resolve(p))), path.basename(p)));
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** CSV بسيط: فواصل، وحقول بين علامات تنصيص، وBOM */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** كلمة سر مؤقتة: 16 حرف عشوائي (من غير الحروف اللي بتتلخبط) + رمز + رقم */
function tempPassword() {
  const pick = (set) => set[crypto.randomInt(set.length)];
  const chars = Array.from({ length: 14 }, () => pick(PW_ALPHABET));
  chars.push(pick(PW_SYMBOLS), pick('23456789'));
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

/**
 * بيراجع القايمة على الأدوار والمستخدمين والمشاريع الموجودة.
 * كل سطر: { line, username, name, role, projectScope, status: 'create'|'exists'|'error', reasons }
 */
function plan(csvText, { roles, users, projects }) {
  const rows = parseCsv(csvText);
  if (!rows.length) return { error: 'القايمة فاضية' };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (n) => head.indexOf(n);
  for (const n of ['username', 'role']) if (col(n) < 0) return { error: `العمود «${n}» ناقص في أول سطر (المطلوب: username,name,role,projects)` };
  const roleKeys = new Set(roles);
  const existing = new Set(users.map((u) => String(u.username).toLowerCase()));
  const projIndex = new Map();
  for (const p of projects) for (const k of [p.id, p.code, p.name]) if (k) projIndex.set(String(k).trim().toLowerCase(), p.id);
  const seen = new Map();
  const out = [];
  rows.slice(1).forEach((r, i) => {
    const get = (n) => (col(n) >= 0 ? String(r[col(n)] ?? '').trim() : '');
    const line = i + 2;
    const username = get('username');
    const role = get('role');
    const name = get('name');
    const projRefs = get('projects').split('|').map((x) => x.trim()).filter(Boolean);
    const reasons = [];
    if (!username) reasons.push('اسم المستخدم فاضي');
    else if (!USERNAME_RE.test(username)) reasons.push('اسم المستخدم: من 3 لـ 64، حروف وأرقام و . _ @ - بس');
    const key = username.toLowerCase();
    if (username && seen.has(key)) reasons.push(`مكرر مع السطر ${seen.get(key)}`);
    else if (username) seen.set(key, line);
    if (!role) reasons.push('الدور فاضي');
    else if (role === 'custom') reasons.push('دور «custom» صلاحياته بتتحدد من شاشة المستخدمين');
    else if (!roleKeys.has(role)) reasons.push(`دور مش موجود: ${role}`);
    if (name.length > 120) reasons.push('الاسم أطول من 120 حرف');
    let projectScope = null;
    if (SCOPED_ROLES.includes(role)) {
      if (!projRefs.length) reasons.push('الدور ده لازمه مشروع واحد على الأقل في عمود projects');
      const ids = [];
      for (const ref of projRefs) {
        const id = projIndex.get(ref.toLowerCase());
        if (!id) reasons.push(`مشروع مش موجود: ${ref}`);
        else if (!ids.includes(id)) ids.push(id);
      }
      projectScope = ids;
    } else if (projRefs.length && roleKeys.has(role)) reasons.push('عمود projects للمدير المشروع والسلامة والجودة بس (الباقي بيشوف كل المشاريع)');
    const status = reasons.length ? 'error' : existing.has(key) ? 'exists' : 'create';
    out.push({ line, username, name, role, projectScope, status, reasons });
  });
  const byRole = {};
  for (const r of out) if (r.status !== 'error') { const b = (byRole[r.role] ??= { create: 0, exists: 0 }); b[r.status]++; }
  const count = (s) => out.filter((r) => r.status === s).length;
  return { rows: out, byRole, totals: { create: count('create'), exists: count('exists'), error: count('error') } };
}

const LABEL = { create: 'هيتعمل', exists: 'موجود', error: 'غلط', created: 'اتعمل', failed: 'فشل' };

function printPlan(p, log = console.log) {
  for (const r of p.rows) log(`  سطر ${r.line}: ${r.username || '—'} (${r.role || '—'}) ← ${LABEL[r.status]}${r.reasons.length ? `: ${r.reasons.join('؛ ')}` : ''}`);
  log('');
  log('  العدد لكل دور:');
  for (const [role, b] of Object.entries(p.byRole).sort()) log(`    ${role}: هيتعمل ${b.create}، موجود ${b.exists}`);
  log(`  الإجمالي: هيتعمل ${p.totals.create}، موجود ${p.totals.exists}، غلط ${p.totals.error}`);
}

async function api(base, token, method, url, body) {
  let res;
  try {
    res = await fetch(`${base}${url}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw new Error(`مش قادر يوصل للسيرفر: ${e.cause && e.cause.message ? e.cause.message : e.message}`); }
  if (res.status === 401) throw new Error('التوكن مش صالح أو خلص (صالح 15 دقيقة): خد توكن جديد وشغّله تاني.');
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

async function main(argv = process.argv.slice(2)) {
  const die = (m) => { console.error(`✗ ${m}`); return 2; };
  const execute = argv.includes('--execute');
  const oi = argv.indexOf('--out');
  const outDir = oi >= 0 ? argv[oi + 1] : undefined;
  const csvPath = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--out');
  if (!csvPath) return die('اكتب مسار القايمة (CSV برّه المستودع). مثال: node tools/ops/provision-users.js /srv/erp/private/users.csv');
  if (insideRepo(csvPath)) return die('القايمة فيها بيانات حقيقية: ممنوع تبقى جوّه المستودع.');
  if (execute) {
    if (!outDir) return die('مع --execute لازم --out <مجلد برّه المستودع> لملف كلمات السر المؤقتة.');
    if (insideRepo(outDir)) return die('ملف كلمات السر ممنوع يتكتب جوّه المستودع.');
  }
  const base = String(process.env.MB_URL || '').replace(/\/$/, '');
  const token = process.env.MB_TOKEN;
  if (!base || !token) return die('MB_URL وMB_TOKEN مطلوبين (توكن مدير النظام).');
  let text;
  try { text = fs.readFileSync(csvPath, 'utf8'); } catch { return die(`مش قادر يقرا القايمة: ${csvPath}`); }

  const [roles, users, projects] = await Promise.all([
    api(base, token, 'GET', '/api/roles'), api(base, token, 'GET', '/api/users'), api(base, token, 'GET', '/api/v1/projects'),
  ]);
  if (users.status === 403) return die('التوكن ده مش لمدير النظام (محتاج صلاحية إدارة المستخدمين).');
  for (const [n, r] of [['الأدوار', roles], ['المستخدمين', users], ['المشاريع', projects]]) if (r.status !== 200) return die(`مش قادر يقرا ${n} (${r.status})`);
  const p = plan(text, { roles: roles.data.map((r) => r.key), users: users.data, projects: projects.data.rows || [] });
  if (p.error) return die(p.error);

  console.log(execute ? 'التنفيذ — القايمة بعد المراجعة:' : 'تجربة (مفيش حفظ):');
  printPlan(p);
  if (!execute) {
    console.log('');
    console.log(p.totals.error ? '✗ صلّح السطور الغلط وشغّل التجربة تاني.' : `✓ القايمة سليمة. للتنفيذ: نفس الأمر + --execute --out <مجلد برّه المستودع>`);
    return p.totals.error ? 1 : 0;
  }
  if (p.totals.error) { console.log('\n✗ مفيش تنفيذ: فيه سطور غلط. صلّحها الأول.'); return 1; }
  if (!p.totals.create) { console.log('\n✓ مفيش حسابات جديدة: كله موجود.'); return 0; }

  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
  const pwFile = path.join(outDir, `TEMP_PASSWORDS_${stamp}.csv`);
  // بيتفتح مرة واحدة وبيتكتب فيه بعد كل حساب، فلو حصل انقطاع الكلمات اللي اتعملت مابتضيعش
  const fd = fs.openSync(pwFile, 'wx', 0o600);
  fs.writeSync(fd, '﻿username,name,role,temporaryPassword\n');
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  let created = 0, failed = 0;
  console.log('');
  try {
    for (const r of p.rows.filter((x) => x.status === 'create')) {
      const password = tempPassword();
      const res = await api(base, token, 'POST', '/api/users', {
        username: r.username, name: r.name, role: r.role, password, mustChangePassword: true,
        ...(r.projectScope ? { projectScope: r.projectScope } : {}),
      });
      if (res.status === 201 || res.status === 200) {
        fs.writeSync(fd, `${[r.username, r.name, r.role, password].map(q).join(',')}\n`);
        created++;
        console.log(`  سطر ${r.line}: ${r.username} ← ${LABEL.created}`);
      } else if (res.status === 409) {
        console.log(`  سطر ${r.line}: ${r.username} ← ${LABEL.exists} (اتعمل من مكان تاني)`);
      } else {
        failed++;
        const msg = res.data && res.data.message ? [].concat(res.data.message).join('؛ ') : `HTTP ${res.status}`;
        console.log(`  سطر ${r.line}: ${r.username} ← ${LABEL.failed}: ${msg}`);
      }
    }
  } finally { fs.closeSync(fd); }
  if (!created) fs.unlinkSync(pwFile);
  console.log('');
  console.log(`  اتعمل ${created}، فشل ${failed}.`);
  if (created) {
    console.log(`  كلمات السر المؤقتة في: ${pwFile} (قراية لصاحبه بس)`);
    console.log('  ⚠️ سلّم كل واحد كلمته بإيدك، وأول دخول هيتطلب منه يغيّرها. بعد التسليم **امسح الملف**.');
  }
  return failed ? 1 : 0;
}

if (require.main === module) main().then((c) => process.exit(c), (e) => { console.error(`✗ ${e && e.message ? e.message : e}`); process.exit(2); });
module.exports = { parseCsv, plan, tempPassword, main };
