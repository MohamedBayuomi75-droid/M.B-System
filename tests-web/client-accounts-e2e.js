// حسابات وتقارير العملاء (13م.6و، DEC-0156 م-4): كشف حساب بمدين/دائن/رصيد بـ Money، المحتجز لوحده، ملخص التقارير، وصلاحية الصفحة. قراءة بس. بيانات تجريبية بس.
// التشغيل: node tests-web/client-accounts-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 14) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const digits = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٬,]/g, '').replace(/٫/g, '.');
  const num = async (sel) => digits((await page.innerText(sel)).trim());

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي', openingBalance: '1000' }), up('projects', 'pA', { name: 'مشروع ألف', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  const fin = await api('POST', '/api/users', { username: 'ac_fin', password: 'Data#User#2026', name: 'مدير مالي', role: 'financeManager' }); eq(fin.status, 201, 'financeManager');
  const cv = await api('POST', '/api/users', { username: 'ac_v', password: 'Data#User#2026', name: 'بدون صلاحية', role: 'viewer' }); eq(cv.status, 201, 'مستخدم بدون صلاحية');
  const contract = await api('POST', '/api/v1/client-contracts', { customerId: 'cu1', projectId: 'pA', title: 'عقد', originalValue: '1000000', retentionPct: '10' }); eq(contract.status, 201, 'عقد');
  execFileSync('node', [path.join(__dirname, '../tools/ops/dev-seed-approvals.js'), '--execute'], { env: { ...process.env, MB_URL: url, MB_TOKEN: adminTok }, encoding: 'utf8' });
  const cert = await api('POST', '/api/v1/client-certificates', { contractId: contract.body.id, certDate: '2026-03-01', currentWorks: '100000' }); eq(cert.status, 201, 'مستخلص');
  const sub = await api('POST', `/api/v1/client-certificates/${cert.body.id}/submit`); eq(sub.status, 200, 'إرسال');
  const actx = await browser.newContext();
  const lg = await actx.request.post(url + '/api/auth/login', { data: { username: 'ac_fin', password: 'Data#User#2026' } });
  const ftok = (await lg.json()).accessToken;
  eq((await actx.request.post(url + `/api/v1/approvals/requests/${sub.body.approvalRequestId}/approve`, { headers: { Authorization: 'Bearer ' + ftok, 'Idempotency-Key': 'e2e-appr-' + Date.now() }, data: {} })).status(), 200, 'اعتماد المستخلص');
  await actx.close();
  eq((await api('POST', '/api/v1/client-collections', { customerId: 'cu1', certificateId: cert.body.id, collectionDate: '2026-03-05', amount: '30000.25', method: 'نقدي' })).status, 201, 'تحصيل');

  console.log('[13م.6و] ملخص وكشف حساب');
  await page.goto(url + '/app/client-accounts'); await page.waitForSelector('#acSumTable', { timeout: 20000 }); await settle(300);
  eq(await num('#acTotBilled'), '90000.00', 'مستخلصات معتمدة 90000 (100000 − محتجز 10%)');
  eq(await num('#acTotColl'), '30000.25', 'تحصيلات');
  eq(await num('#acTotBal'), '60999.75', 'الرصيد = 1000 + 90000 − 30000.25');
  eq(await num('#acTotRet'), '10000.00', 'المحتجز لوحده');
  await page.click('.ac-pick'); await page.waitForSelector('#acStmt'); await settle(400);
  eq(await num('#acOpening'), '1000.00', 'افتتاحي'); eq(await num('#acClosing'), '60999.75', 'ختامي');
  eq((await page.$$('#acStmt tbody tr')).length, 2, 'حركتين (مستخلص + تحصيل)');
  ok(/غير معتمد محاسبيًا/.test(await page.innerText('#acPage')), 'تنبيه الافتتاحي غير المعتمد');
  await page.fill('#acFrom', '2026-03-03'); await page.click('#acApply'); await settle(600);
  eq(await num('#acOpening'), '91000.00', 'فلتر التاريخ: المستخلص قبل الفترة دخل في الافتتاحي'); eq((await page.$$('#acStmt tbody tr')).length, 1, 'حركة واحدة في الفترة');
  const stmtPath = '/api/v1/client-accounts/cu1/statement', applyFrom = async (d) => { await page.fill('#acFrom', d); await page.click('#acApply'); };
  await staleReply(page, { name: 'كشف العميل: رد فترة قديمة مايكتبش فوق الأحدث', match: stmtPath, read: '#acStmt', older: () => applyFrom('2030-01-01'), newer: () => applyFrom('2026-03-03') });

  console.log('[كشوف الحسابات] الرد المتأخر');
  await page.goto(url + '/app/account-statements?kind=client&id=cu1'); await page.waitForSelector('#asTable', { timeout: 20000 });
  const showFrom = async (d) => { await page.fill('#asFrom', d); await page.click('#asShow'); };
  await staleReply(page, { name: 'كشوف الحسابات: رد فترة قديمة مايكتبش فوق الأحدث', match: stmtPath, read: '#asTable', older: () => showFrom('2030-01-01'), newer: () => showFrom('2026-03-03') });
  await staleReply(page, { name: 'كشوف الحسابات: الرد القديم مايرجعش بعد مسح الطرف', match: stmtPath, read: () => page.locator('#asTable').count(), quiet: true,
    older: () => page.click('#asShow'), newer: () => page.selectOption('#asParty', '') });
  await staleReply(page, { name: 'كشوف الحسابات: أطراف نوع قديم ماتكتبش فوق النوع الأحدث', match: /^\/api\/v1\/(supplier-invoices\/options|client-accounts)$/, read: () => page.locator('#asParty option').allInnerTexts().then((x) => x.join('|')),
    older: () => page.selectOption('#asKind', 'supplier'), newer: () => page.selectOption('#asKind', 'client') });

  console.log('[13م.6و] التقارير');
  await page.goto(url + '/app/client-reports'); await page.waitForSelector('#rpTable', { timeout: 20000 }); await settle(300);
  eq(await num('#rpContracts'), '1', 'عقد'); eq(await num('#rpCerts'), '1', 'مستخلص معتمد');
  eq(await num('#rpOutstanding'), '59999.75', 'متبقي = 90000 − 30000.25'); eq(await num('#rpRetained'), '10000.00', 'محتجز');

  console.log('[13م.6و] صلاحية القراءة من السيرفر');
  const cu = await api('POST', '/api/users', { username: 'ac_c', password: 'Data#User#2026', name: 'مخصص', role: 'custom', pages: [{ page: 'clients.accounts', view: false, add: false, edit: false, delete: false }] }); eq(cu.status, 201, 'مستخدم مخصص بدون صلاحية');
  const rctx = await browser.newContext();
  const lg2 = await rctx.request.post(url + '/api/auth/login', { data: { username: 'ac_c', password: 'Data#User#2026' } });
  const ctok = (await lg2.json()).accessToken;
  eq((await rctx.request.get(url + '/api/v1/client-accounts', { headers: { Authorization: 'Bearer ' + ctok } })).status(), 403, 'ملخص الحسابات 403 من غير صلاحية');
  eq((await rctx.request.get(url + '/api/v1/client-reports/summary', { headers: { Authorization: 'Bearer ' + ctok } })).status(), 403, 'التقارير 403 من غير صلاحية');
  await rctx.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
