// عقود العملاء وأوامر التغيير (13م.6أ، DEC-0156 م-4): إنشاء عقد بترقيم CT، أمر تغيير بالاعتماد وفصل المهام، القيمة الحالية بـ Money، والمعتمد مابيتعدّلش، و«عرض فقط».
// التشغيل: node tests-web/client-contracts-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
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
  const ap = await api('POST', '/api/users', { username: 'cc_appr', password: 'Data#User#2026', name: 'معتمد', role: 'viewer' });
  eq(ap.status, 201, 'مستخدم المعتمد');
  const cv = await api('POST', '/api/users', { username: 'cc_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' }); eq(cv.status, 201, 'مستخدم «عرض فقط»');
  eq((await api('POST', '/api/v1/approvals/config/document-types', { code: 'client-change-order', name: 'أمر تغيير', module: 'clients.contracts' })).status, 201, 'نوع المستند');
  eq((await api('POST', '/api/v1/approvals/config/workflows', { documentType: 'client-change-order', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: ap.body.id }] }] })).status, 201, 'مسار الاعتماد (اختباري)');

  console.log('[13م.6أ] الشاشة وإنشاء عقد');
  await page.goto(url + '/app/client-contracts'); await page.waitForSelector('#ccTable', { timeout: 20000 }); await settle(300);
  await page.click('#btnNewContract'); await page.waitForSelector('#ccModal');
  await page.selectOption('#ccfCust', 'cu1'); await page.selectOption('#ccfProj', 'pA');
  await page.fill('#ccfTitle', 'عقد تشطيبات'); await page.fill('#ccfValue', '100000.10'); await page.fill('#ccfRet', '5');
  await page.click('#btnSaveCc'); await settle(900);
  const rows = await texts('#ccTable tbody tr td:first-child');
  eq(rows.length, 1, 'عقد واحد'); ok(/^CT-\d{4}-00001$/.test(rows[0]), 'رقم CT بدون فجوات: ' + rows[0]);
  ok(digits((await texts('#ccTable tbody tr td:nth-child(6)'))[0]).startsWith('100000.1'), 'القيمة الحالية = الأصلية');

  console.log('[13م.6أ] أمر تغيير: مسودة ← إرسال ← اعتماد من مستخدم تاني');
  await page.click('.btn-open-cc'); await page.waitForSelector('#ccDetail');
  await page.click('#btnNewVo'); await page.waitForSelector('#voModal');
  await page.fill('#vofTitle', 'أعمال إضافية'); await page.fill('#vofAmount', '0.20'); await page.fill('#vofReason', 'بند إضافي'); await page.click('#btnSaveVo'); await settle(900);
  eq(await texts('#voTable tbody tr td:nth-child(5)'), ['مسودة'], 'مسودة');
  await page.click('.btn-vo-submit'); await settle(900);
  eq(await texts('#voTable tbody tr td:nth-child(5)'), ['قيد الاعتماد'], 'قيد الاعتماد');
  const detail = (await api('GET', '/api/v1/client-contracts')).body[0];
  const full = (await api('GET', '/api/v1/client-contracts/' + detail.id)).body;
  const login = await api('POST', '/api/auth/login', { username: 'cc_appr', password: 'Data#User#2026' });
  eq((await api('POST', `/api/v1/approvals/requests/${full.changeOrders[0].approvalRequestId}/approve`, {}, login.body.accessToken)).status, 200, 'المعتمد اعتمد');
  await page.click('.modal-close >> nth=-1').catch(() => {}); await page.goto(url + '/app/client-contracts'); await page.waitForSelector('#ccTable'); await settle(400);
  await page.click('.btn-open-cc'); await page.waitForSelector('#ccDetail'); await settle(300);
  ok(digits(await page.innerText('#ccdCur')).startsWith('100000.3'), 'القيمة الحالية 100000.30 (Money)');
  eq(await texts('#voTable tbody tr td:nth-child(5)'), ['معتمد'], 'الأمر معتمد');
  eq((await page.$$('.btn-vo-submit')).length + (await page.$$('.btn-vo-cancel')).length, 0, 'المعتمد من غير إرسال/إلغاء');

  await page.goto(url + '/app/client-contracts'); await page.waitForSelector('#ccTable'); await settle(400);
  await staleReply(page, { name: 'العقود: رد حالة قديمة مايكتبش فوق الأحدث', match: '/api/v1/client-contracts', read: '#ccTable',
    older: () => page.selectOption('#ccStatus', 'ملغي'), newer: () => page.selectOption('#ccStatus', '') });

  console.log('[13م.6أ] «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'cc_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn'); await p2.waitForTimeout(1500);
  await p2.goto(url + '/app/client-contracts'); await p2.waitForTimeout(2500);
  const denied = (await p2.$('#ccTable')) === null || (await p2.$eval('#btnNewContract', (b) => b.disabled).catch(() => true));
  ok(denied, 'المشاهد من غير صلاحية إضافة (الصفحة مقفولة أو الزر معطّل)');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
