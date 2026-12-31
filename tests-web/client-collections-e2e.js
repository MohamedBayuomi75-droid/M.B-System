// تحصيلات العملاء (13م.6د، DEC-0156 م-4): تحصيل بترقيم CR مربوط بمستخلص معتمد، تحديث المحصّل والحالة، رفض الزيادة، إلغاء بسبب، و«عرض فقط». بيانات تجريبية بس.
// التشغيل: node tests-web/client-collections-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
const { answer } = require(path.join(__dirname, 'lib/ask'));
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

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('projects', 'pA', { name: 'مشروع ألف', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  const fin = await api('POST', '/api/users', { username: 'co_fin', password: 'Data#User#2026', name: 'مدير مالي', role: 'financeManager' }); eq(fin.status, 201, 'مستخدم financeManager');
  const cv = await api('POST', '/api/users', { username: 'co_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' }); eq(cv.status, 201, 'مستخدم «عرض فقط»');
  const contract = await api('POST', '/api/v1/client-contracts', { customerId: 'cu1', projectId: 'pA', title: 'عقد', originalValue: '1000000', retentionPct: '10' }); eq(contract.status, 201, 'عقد');
  execFileSync('node', [path.join(__dirname, '../tools/ops/dev-seed-approvals.js'), '--execute'], { env: { ...process.env, MB_URL: url, MB_TOKEN: adminTok }, encoding: 'utf8' });
  const cert = await api('POST', '/api/v1/client-certificates', { contractId: contract.body.id, certDate: '2026-03-01', currentWorks: '100000' }); eq(cert.status, 201, 'مستخلص');
  const sub = await api('POST', `/api/v1/client-certificates/${cert.body.id}/submit`); eq(sub.status, 200, 'إرسال للاعتماد');
  const actx = await browser.newContext();
  const lg = await actx.request.post(url + '/api/auth/login', { data: { username: 'co_fin', password: 'Data#User#2026' } });
  const ftok = (await lg.json()).accessToken;
  eq((await actx.request.post(url + `/api/v1/approvals/requests/${sub.body.approvalRequestId}/approve`, { headers: { Authorization: 'Bearer ' + ftok, 'Idempotency-Key': 'e2e-appr-' + Date.now() }, data: {} })).status(), 200, 'اعتماد المستخلص');
  await actx.close();

  console.log('[13م.6د] تحصيل مربوط بمستخلص');
  await page.goto(url + '/app/client-collections'); await page.waitForSelector('#coTable', { timeout: 20000 }); await settle(300);
  await page.click('#btnNewColl'); await page.waitForSelector('#coModal');
  await page.selectOption('#cofCust', 'cu1'); await page.selectOption('#cofCert', cert.body.id); await settle(300);
  eq(await page.inputValue('#cofAmount'), '90000', 'المبلغ المقترح = المتبقي');
  await page.fill('#cofAmount', '30000.50'); await page.click('#btnSaveColl'); await settle(900);
  const rows = await texts('#coTable tbody tr td:first-child');
  eq(rows.length, 1, 'تحصيل واحد'); ok(/^CR-\d{4}-00001$/.test(rows[0]), 'رقم CR بدون فجوات: ' + rows[0]);
  let c = (await api('GET', '/api/v1/client-certificates/' + cert.body.id)).body;
  eq(c.status, 'محصّل جزئياً', 'حالة المستخلص محصّل جزئياً'); eq(c.collected, '30000.500000', 'المحصّل على المستخلص');

  console.log('[13م.6د] زيادة عن المتبقي مرفوضة');
  const rctx = await browser.newContext(); // من برّه الصفحة عشان خطأ 422 المتوقع مايتحسبش خطأ في الكونسول
  const over = await rctx.request.post(url + '/api/v1/client-collections', { headers: { Authorization: 'Bearer ' + adminTok, 'Idempotency-Key': 'e2e-over-' + Date.now() }, data: { customerId: 'cu1', certificateId: cert.body.id, collectionDate: '2026-03-12', amount: '90000', method: 'شيك', refNo: 'E-OVER' } });
  eq(over.status(), 422, 'زيادة عن المتبقي = 422'); eq((await over.json()).code, 'OVER_COLLECTION', 'OVER_COLLECTION'); await rctx.close();
  await page.click('#btnNewColl'); await page.waitForSelector('#coModal');
  await page.selectOption('#cofCust', 'cu1'); await page.selectOption('#cofCert', cert.body.id); await page.fill('#cofAmount', '59999.50'); await page.click('#btnSaveColl'); await settle(900);
  c = (await api('GET', '/api/v1/client-certificates/' + cert.body.id)).body; eq(c.status, 'محصّل', 'المستخلص محصّل بالكامل');

  console.log('[13م.6د] إلغاء بسبب بيرجّع المتبقي');
  void answer(page, 'شيك مرتد');
  await page.click('.btn-cancel-co >> nth=0'); await settle(1000);
  c = (await api('GET', '/api/v1/client-certificates/' + cert.body.id)).body; eq(c.status, 'محصّل جزئياً', 'رجع محصّل جزئياً بعد الإلغاء');
  ok((await texts('#coTable tbody tr')).some((t) => t.includes('ملغي') && t.includes('شيك مرتد')), 'الملغي ظاهر بسببه (مفيش مسح)');

  await staleReply(page, { name: 'التحصيلات: رد حالة قديمة مايكتبش فوق الأحدث', match: '/api/v1/client-collections', read: '#coTable',
    older: () => page.selectOption('#coStatus', 'ملغي'), newer: () => page.selectOption('#coStatus', 'مسجّل') });

  console.log('[13م.6د] «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'co_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn'); await p2.waitForTimeout(1500);
  await p2.goto(url + '/app/client-collections'); await p2.waitForTimeout(2500);
  const denied = (await p2.$('#coTable')) === null || (await p2.$eval('#btnNewColl', (b) => b.disabled).catch(() => true));
  ok(denied, 'المشاهد من غير صلاحية إضافة (الصفحة مقفولة أو الزر معطّل)');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
