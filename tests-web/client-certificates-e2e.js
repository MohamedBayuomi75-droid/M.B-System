// مستخلصات العملاء (13م.6ج، DEC-0156 م-4): إنشاء مستخلص تراكمي F-03 بترقيم CC، الإرسال للاعتماد بمسار التطوير الافتراضي (tools/ops/dev-seed-approvals.js)،
// الاعتماد من financeManager (فصل المهام)، مستخلص تاني تراكمي، والمعتمد مابيتعدّلش، و«عرض فقط». بيانات تجريبية بس.
// التشغيل: node tests-web/client-certificates-e2e.js (build للسيرفر والواجهة + PostgreSQL).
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
  const texts = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent.trim()), sel);
  const digits = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٬,]/g, '').replace(/٫/g, '.');

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('projects', 'pA', { name: 'مشروع ألف', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  const fin = await api('POST', '/api/users', { username: 'cr_fin', password: 'Data#User#2026', name: 'مدير مالي', role: 'financeManager' }); eq(fin.status, 201, 'مستخدم financeManager');
  const cv = await api('POST', '/api/users', { username: 'cr_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' }); eq(cv.status, 201, 'مستخدم «عرض فقط»');
  const contract = await api('POST', '/api/v1/client-contracts', { customerId: 'cu1', projectId: 'pA', title: 'عقد المستخلصات', originalValue: '1000000', retentionPct: '10' });
  eq(contract.status, 201, 'عقد تجريبي');

  console.log('[13م.6ج] مسار الاعتماد الافتراضي للتطوير (مستخدم واحد ما يفضلش على NO_WORKFLOW)');
  const run = (extra) => execFileSync('node', [path.join(__dirname, '../tools/ops/dev-seed-approvals.js'), ...extra], { env: { ...process.env, MB_URL: url, MB_TOKEN: adminTok }, encoding: 'utf8' });
  ok(/هيتعمل نوع مستند: client-certificate/.test(run([])), 'التجربة بتقول هيتعمل (من غير كتابة)');
  eq((await api('GET', '/api/v1/approvals/config/workflows?documentType=client-certificate')).body.length ?? 0, 0, 'التجربة ما كتبتش حاجة');
  run(['--execute']);
  ok(/موجود مسار اعتماد: client-certificate/.test(run(['--execute'])), 'التشغيل التاني idempotent');
  let refused = false;
  try { execFileSync('node', [path.join(__dirname, '../tools/ops/dev-seed-approvals.js'), '--execute'], { env: { ...process.env, MB_URL: 'https://erp.example.com', MB_TOKEN: 'x' }, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { refused = e.status === 2; }
  ok(refused, 'بيرفض أي رابط مش localhost');

  console.log('[13م.6ج] الشاشة وإنشاء مستخلص (F-03)');
  await page.goto(url + '/app/client-certificates'); await page.waitForSelector('#crTable', { timeout: 20000 }); await settle(300);
  await page.click('#btnNewCert'); await page.waitForSelector('#crModal');
  await page.selectOption('#crfContract', contract.body.id); await settle(500);
  ok(/آخر مستخلص معتمد/.test(await page.innerText('#crfPrev')), 'عرض أساس «السابق»');
  eq(await page.inputValue('#crfRet'), '10', 'نسبة الاحتجاز من العقد');
  await page.fill('#crfWorks', '100000'); await page.fill('#crfWht', '3');
  await page.click('#btnSaveCert'); await settle(900);
  eq((await texts('#crTable tbody tr td:first-child')).length, 1, 'مستخلص واحد');
  ok(/^CC-\d{4}-00001$/.test((await texts('#crTable tbody tr td:first-child'))[0]), 'رقم CC بدون فجوات');
  await page.waitForSelector('#crTable .jr-link', { timeout: 10000 });
  ok((await page.innerText('#crTable .jr-link')).includes('لسه ما اترحّلش'), 'عمود «القيد» بيقول إن المستخلص لسه ما اترحّلش');
  ok((await page.innerText('#crTable')).includes('ضرائب غير معتمدة'), 'علامة الضرائب غير المعتمدة');
  await page.click('.btn-open-cr'); await page.waitForSelector('#crDetail'); await settle(300);
  ok(digits(await page.innerText('#crdGross')).startsWith('100000'), 'إجمالي تراكمي 100000');
  ok(digits(await page.innerText('#crdNet')).startsWith('87000'), 'صافي = 100000 − 10000 − 3000');
  await page.click('#btnSubmitCert'); await settle(900);
  const full = (await api('GET', '/api/v1/client-certificates')).body[0];
  eq(full.status, 'قيد الاعتماد', 'اتبعت للاعتماد (من غير NO_WORKFLOW)');
  // الاعتماد من سياق متصفح منفصل (عشان جلسة الصفحة الأساسية ماتتبدلش)
  const actx = await browser.newContext();
  const lg = await actx.request.post(url + '/api/auth/login', { data: { username: 'cr_fin', password: 'Data#User#2026' } });
  const ftok = (await lg.json()).accessToken;
  eq((await actx.request.post(url + `/api/v1/approvals/requests/${full.approvalRequestId}/approve`, { headers: { Authorization: 'Bearer ' + ftok, 'Idempotency-Key': 'e2e-appr-' + Date.now() }, data: {} })).status(), 200, 'financeManager اعتمد');
  await actx.close();
  eq((await api('GET', '/api/v1/client-certificates/' + full.id)).body.status, 'معتمد', 'المستخلص معتمد');

  console.log('[13م.6ج] مستخلص تاني تراكمي + المعتمد مابيتعدّلش');
  await page.goto(url + '/app/client-certificates'); await settle(2500); await page.waitForSelector('#crTable'); await settle(400);
  await page.click('#btnNewCert'); await page.waitForSelector('#crModal');
  await page.selectOption('#crfContract', contract.body.id); await settle(500);
  eq(await page.inputValue('#crfWht'), '3', 'نسبة الخصم تحت الحساب متحمّلة من السابق');
  await page.fill('#crfWorks', '50000'); await page.click('#btnSaveCert'); await settle(900);
  const two = (await api('GET', '/api/v1/client-certificates?status=مسودة')).body[0];
  eq(two.certNo, 2, 'رقم المستخلص 2');
  ok(two.prevCumulativeGross.startsWith('100000'), 'السابق = 100000');
  ok(two.cumulativeGross.startsWith('150000'), 'التراكمي = 150000');
  ok(two.periodDue.startsWith('43500'), 'مستحق الفترة = (150000 − 15000 − 4500) − 87000 = 43500: ' + two.periodDue);
  await page.click(`[data-cr="${full.id}"] .btn-open-cr`); await page.waitForSelector('#crDetail'); await settle(300);
  eq((await page.$$('#btnEditCert')).length, 0, 'المعتمد من غير تعديل');

  await page.goto(url + '/app/client-certificates'); await page.waitForSelector('#crTable'); await settle(400);
  await staleReply(page, { name: 'المستخلصات: رد حالة قديمة مايكتبش فوق الأحدث', match: '/api/v1/client-certificates', read: '#crTable',
    older: () => page.selectOption('#crStatus', 'معتمد'), newer: () => page.selectOption('#crStatus', 'مسودة') });

  console.log('[13م.6ج] «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'cr_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn'); await p2.waitForTimeout(1500);
  await p2.goto(url + '/app/client-certificates'); await p2.waitForTimeout(2500);
  const denied = (await p2.$('#crTable')) === null || (await p2.$eval('#btnNewCert', (b) => b.disabled).catch(() => true));
  ok(denied, 'المشاهد من غير صلاحية إضافة (الصفحة مقفولة أو الزر معطّل)');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
