// CRM العملاء + المقارنة (13م.6ز، DEC-0156 م-4): فرص وأنشطة ومتابعات وإلغاء بسبب، ومقارنة حصر/مقايسة بـ Money، وصلاحيات. بيانات تجريبية بس.
// التشغيل: node tests-web/client-crm-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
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
  const digits = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٬,]/g, '').replace(/٫/g, '.').replace(/[⁦⁩]/g, '').replace(/[\u061c\u200e\u200f]/g, '').replace(/−/g, '-');
  const num = async (sel) => digits((await page.innerText(sel)).trim());

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('projects', 'pA', { name: 'مشروع ألف', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  const bq = await api('POST', '/api/v1/client-boqs', { customerId: 'cu1', projectId: 'pA', title: 'مقايسة', items: [{ code: 'A1', name: 'خرسانة', unit: 'م3', qty: '100', price: '10.5' }, { code: 'B2', name: 'حديد', unit: 'طن', qty: '5', price: '30000' }] }); eq(bq.status, 201, 'مقايسة');
  const sv = await api('POST', '/api/v1/client-surveys', { customerId: 'cu1', projectId: 'pA', items: [{ code: 'A1', name: 'خرسانة', unit: 'م3', qty: '110', price: '10.5' }] }); eq(sv.status, 201, 'حصر');

  console.log('[13م.6ز] فرص CRM');
  await page.goto(url + '/app/client-crm'); await page.waitForSelector('#crmOppTable', { timeout: 20000 }); await settle(300);
  await page.click('#btnNewOpp'); await page.waitForSelector('#crmOppModal');
  await page.selectOption('#opfCust', 'cu1'); await page.fill('#opfTitle', 'مبنى إداري'); await page.fill('#opfVal', '100000.5'); await page.selectOption('#opfStage', 'عرض سعر');
  await page.click('#btnSaveOpp'); await page.waitForSelector('#crmOppModal', { state: 'detached' }); await settle(500);
  eq((await page.$$('#crmOppTable tbody tr[data-opp]')).length, 1, 'فرصة في الجدول');
  ok(/^OP-\d{4}-00001/.test((await page.innerText('#crmOppTable tbody tr')).trim()), 'كود OP بدون فجوات');
  eq(await num('#crmPipeline'), '100000.50', 'قيمة المسار بـ Money');
  await page.selectOption('.crm-stage-sel', 'فوز'); await settle(700);
  eq(await num('#crmPipeline'), '0.00', 'الفوز بيطلع من المسار المفتوح'); eq(await num('#crmWins'), '1', 'فوز = 1');
  await page.selectOption('.crm-stage-sel', 'تفاوض'); await settle(700);
  eq(await num('#crmPipeline'), '100000.50', 'رجوع للمسار');

  console.log('[13م.6ز] الأنشطة والمتابعات');
  await page.click('.btn-opp-act'); await page.waitForSelector('#crmActModal');
  await page.selectOption('#acfCh', 'زيارة'); await page.fill('#acfDate', '2026-01-10'); await page.fill('#acfNext', '2026-01-20'); await page.fill('#acfNote', 'زيارة موقع');
  await page.click('#btnSaveAct'); await page.waitForSelector('#crmActTable', { timeout: 10000 }); await settle(500);
  eq(await num('#crmActTotal'), '1', 'نشاط واحد'); eq(await num('#crmActDue'), '1', 'متابعة مستحقة');
  await page.click('.btn-act-done'); await settle(700);
  eq(await num('#crmActDue'), '0', 'المتابعة اتعلّمت منجزة');
  void answer(page, 'تسجيل بالغلط');
  await page.click('.btn-act-cancel'); await settle(700);
  eq(await num('#crmActTotal'), '0', 'الإلغاء بسبب شال النشاط من القايمة');
  await page.click('#crmTabOpps'); await page.waitForSelector('#crmOppTable'); await settle(400);
  void answer(page, 'مكررة');
  await page.click('.btn-opp-cancel'); await settle(700);
  eq((await page.$$('#crmOppTable tbody tr[data-opp]')).length, 0, 'الفرصة الملغية اختفت (مفيش حذف)');
  const keep = await api('GET', '/api/v1/client-crm/opportunities');
  eq(keep.body.items.length, 0, 'API مش بيرجّع الملغي');

  console.log('[13م.6ز] المقارنة');
  await page.goto(url + '/app/client-comparison'); await page.waitForSelector('#cmpCust', { timeout: 20000 }); await settle(300);
  await page.selectOption('#cmpCust', 'cu1'); await settle(600);
  await page.selectOption('#cmpSurvey', sv.body.id); await settle(300);
  await page.selectOption('#cmpBoq', bq.body.id); await page.waitForSelector('#cmpTable'); await settle(500);
  eq(await num('#cmpSVal'), '1155.00', 'قيمة الحصر'); eq(await num('#cmpBVal'), '151050.00', 'قيمة المقايسة'); eq(await num('#cmpDVal'), '-149895.00', 'الفرق');
  eq(await page.innerText('tr[data-key="c:a1"] .cmp-state'), 'حصر أكبر', 'خرسانة: حصر أكبر');
  eq(await page.innerText('tr[data-key="c:b2"] .cmp-state'), 'مقايسة بدون حصر', 'حديد: مقايسة بدون حصر');
  await staleReply(page, { name: 'المقارنة: رد اختيار قديم مايكتبش فوق الأحدث', match: '/api/v1/client-comparison', read: '#cmpTable',
    older: () => page.selectOption('#cmpBoq', ''), newer: () => page.selectOption('#cmpBoq', bq.body.id) });
  await staleReply(page, { name: 'المقارنة: الرد القديم مايرجعش بعد مسح العميل', match: '/api/v1/client-comparison', read: () => page.locator('#cmpTable').count(), quiet: true,
    older: () => page.selectOption('#cmpBoq', ''), newer: () => page.selectOption('#cmpCust', '') });

  console.log('[13م.6ز] صلاحية القراءة من السيرفر');
  const cu = await api('POST', '/api/users', { username: 'crm_c', password: 'Data#User#2026', name: 'مخصص', role: 'custom', pages: [{ page: 'clients.crm', view: true, add: false, edit: false, delete: false }] }); eq(cu.status, 201, 'مستخدم مشاهدة فقط');
  const rctx = await browser.newContext();
  const lg = await rctx.request.post(url + '/api/auth/login', { data: { username: 'crm_c', password: 'Data#User#2026' } });
  const ctok = (await lg.json()).accessToken;
  const H = { Authorization: 'Bearer ' + ctok };
  eq((await rctx.request.get(url + '/api/v1/client-crm/opportunities', { headers: H })).status(), 200, 'المشاهد يقرأ CRM');
  eq((await rctx.request.post(url + '/api/v1/client-crm/opportunities', { headers: { ...H, 'Idempotency-Key': 'e2e-v-1' }, data: { customerId: 'cu1', title: 'x' } })).status(), 403, 'المشاهد ما يكتبش');
  eq((await rctx.request.get(url + '/api/v1/client-comparison', { headers: H })).status(), 403, 'المقارنة 403 من غير صلاحية');
  await rctx.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
