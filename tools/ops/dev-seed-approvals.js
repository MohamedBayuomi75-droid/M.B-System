#!/usr/bin/env node
/* eslint-disable no-console */
// مسارات اعتماد افتراضية لبيئة التطوير/الاختبار فقط (الدفعة 6، 13م.6ج) — عشان شاشات «أوامر التغيير» و«المستخلصات»
// ماتفضلش واقفة على NO_WORKFLOW بعد التركيب الجديد.
//
//   MB_URL=http://localhost:3000 MB_TOKEN=<توكن مدير النظام> node tools/ops/dev-seed-approvals.js [--execute]
//
//   - الافتراضي **تجربة** (مفيش أي كتابة). `--execute` بيعمل اللي ناقص بس (تشغيله تاني ما بيكررش حاجة).
//   - بيرفض يشتغل لو الرابط مش localhost / 127.0.0.1 / ::1، أو NODE_ENV=production (مفيش إعداد على الإنتاج من هنا).
//   - بيعمل نوع المستند (لو مش موجود) ومسار من مستوى واحد: أي مستخدم بدور `financeManager` (ANY).
//   - **مابيلمسش** قيود فصل المهام: المنشئ مابيعتمدش مستندُه (SELF_APPROVAL) والنوعين إلزامي فيهم الفصل.
//     يعني مطلوب حسابين: واحد بدور clientsAccounts/clientsSales (بيجهّز ويرسل) وواحد financeManager (بيعتمد).
//   - مفيش بيانات حقيقية: الأسماء والأكواد ثابتة ووصفية.
'use strict';

const TYPES = [
  { code: 'client-change-order', name: 'أمر تغيير عقد عميل', module: 'clients.contracts' },
  { code: 'client-certificate', name: 'مستخلص عميل', module: 'clients.invoices' },
];
const WORKFLOW = { levels: [{ mode: 'ANY', approvers: [{ type: 'ROLE', ref: 'financeManager' }] }] };

const execute = process.argv.includes('--execute');
const base = (process.env.MB_URL || 'http://localhost:3000').replace(/\/+$/, '');
const token = process.env.MB_TOKEN || '';

function fail(msg, code = 2) { console.error('✗ ' + msg); process.exit(code); }
let host;
try { host = new URL(base).hostname; } catch { fail('MB_URL مش رابط صحيح'); }
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) fail(`مرفوض: ${host} مش بيئة تطوير محلية (السكريبت ده للتطوير فقط)`);
if (process.env.NODE_ENV === 'production') fail('مرفوض: NODE_ENV=production');
if (!token) fail('لازم MB_TOKEN (توكن مدير النظام)');

async function api(method, path, body) {
  const r = await fetch(base + '/api/v1/approvals' + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
}

(async () => {
  const types = await api('GET', '/config/document-types');
  if (types.status !== 200) fail(`مقدرتش أقرأ الأنواع (${types.status}) — تأكد من التوكن`);
  const have = new Set((types.body.items || types.body || []).map((t) => t.code));
  for (const t of TYPES) {
    if (!have.has(t.code)) {
      console.log(`${execute ? 'إنشاء' : 'هيتعمل'} نوع مستند: ${t.code}`);
      if (execute) { const r = await api('POST', '/config/document-types', t); if (r.status !== 201) fail(`فشل إنشاء ${t.code}: ${r.status} ${r.body.code || ''}`, 1); }
    } else console.log(`موجود نوع مستند: ${t.code}`);
    const wf = await api('GET', `/config/workflows?documentType=${encodeURIComponent(t.code)}`);
    const list = wf.body.items || wf.body || [];
    if (Array.isArray(list) && list.length) { console.log(`موجود مسار اعتماد: ${t.code}`); continue; }
    console.log(`${execute ? 'إنشاء' : 'هيتعمل'} مسار اعتماد (financeManager): ${t.code}`);
    if (execute) { const r = await api('POST', '/config/workflows', { documentType: t.code, ...WORKFLOW }); if (r.status !== 201) fail(`فشل إنشاء مسار ${t.code}: ${r.status} ${r.body.code || ''}`, 1); }
  }
  console.log(execute ? '✓ تم' : 'تجربة فقط — أضف --execute للتنفيذ');
})().catch((e) => fail(String(e.message || e), 2));
