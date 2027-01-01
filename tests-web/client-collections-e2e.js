// التحصيل من العملاء من «الذمم والمدفوعات»: ترقيم CR على مستخلص معتمد، تحديث المحصّل والحالة، رفض الزيادة، فتح المستخلص من ورقة التحصيل، إلغاء بسبب، والروابط القديمة، و«عرض فقط». بيانات تجريبية بس.
// التشغيل: node tests-web/client-collections-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, soon, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 14) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const clean = (t) => (t || '').replace(/\s+/g, ' ').trim(), text = async (sel, p = page) => clean(await p.textContent(sel));
  const texts = (sel, p = page) => p.$$eval(sel, (x) => x.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('projects', 'pA', { name: 'مشروع ألف', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  for (const u of ['accounts/load-template', 'cost-centers/sync-projects']) ok((await api('POST', '/api/v1/gl/' + u)).status < 300, 'تجهيز ' + u);
  const cashAccount = (await api('GET', '/api/v1/gl/accounts')).body.rows.find((a) => a.code === '1211').id;
  const till = (await api('POST', '/api/v1/gl/treasuries', { code: 'C1', name: 'خزنة تجريبية', kind: 'cash', accountId: cashAccount })).body; ok(till?.id, 'خزنة تجريبية');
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

  const certificate = async () => { const c = (await api('GET', '/api/v1/client-certificates/' + cert.body.id)).body; return [c.status, c.collected]; };
  const row = '#oiTable tr[data-party="client:cu1"]', left = async () => (await texts(row + ' td.oi-left').catch(() => []));
  const collect = async (amount) => { await page.click(row + ' .oi-pay'); await page.waitForSelector('#cwParty:not([disabled])'); await page.selectOption('#cwTreasury', till.id); if (amount) await page.fill('#cwAmount', amount); await page.click('#cwSave:not([disabled])'); await page.waitForSelector('#cwModal', { state: 'detached' }); };

  console.log('[لنا] المستخلص المعتمد: المستحق لوحده، والمحتجز لوحده');
  await page.goto(url + '/app/client-collections'); await page.waitForURL(/\/receivables\?tab=log&part=collections/); await page.click('#oiIn'); await page.waitForSelector(row);
  eq(await left(), ['90,000.00', '10,000.00', '100,000.00'], 'المستحق ومحتجز الضمان والإجمالي');
  await page.click('#oiTypes [data-type="retention"]'); await soon(async () => [(await text(row)).includes('10,000.00'), (await text(row)).includes('90,000.00')], [true, false], 'فلتر المحتجزات بالمحتجز بس'); await page.click('#oiTypes [data-type="clients"]');

  console.log('[تحصيل] مربوط بالمستخلص، بترقيم من غير فجوات');
  await page.click(row + ' .oi-pay'); await page.waitForSelector('#cwParty:not([disabled])');
  eq([await page.inputValue('#cwParty'), await page.inputValue('#cwDoc'), await page.inputValue('#cwAmount')], ['cu1', cert.body.id, '90000.00'], 'العميل والمستخلص والمتبقي متكتوبين'); await page.click('#cwModal .modal-close');
  await collect('30000.50'); ok((await text('#payDone')).includes('30,000.50'), 'رسالة التأكيد بالمبلغ', await text('#payDone'));
  eq(await certificate(), ['محصّل جزئياً', '30000.500000'], 'حالة المستخلص والمحصّل عليه'); await soon(async () => (await left())[0], '59,999.50', 'والباقي قلّ في الصفحة');

  console.log('[الزيادة] عن المتبقي مرفوضة');
  const rctx = await browser.newContext(); // من برّه الصفحة عشان خطأ 422 المتوقع مايتحسبش خطأ في الكونسول
  const over = await rctx.request.post(url + '/api/v1/client-collections', { headers: { Authorization: 'Bearer ' + adminTok, 'Idempotency-Key': 'e2e-over-' + Date.now() }, data: { customerId: 'cu1', certificateId: cert.body.id, collectionDate: '2026-03-12', amount: '90000', method: 'شيك', refNo: 'E-OVER' } });
  eq([over.status(), (await over.json()).code], [422, 'OVER_COLLECTION'], 'السيرفر بيرفضها'); await rctx.close();
  await page.click(row + ' .oi-pay'); await page.waitForSelector('#cwParty:not([disabled])'); await page.fill('#cwAmount', '60000'); await page.waitForSelector('#cwWhy'); eq(await page.isDisabled('#cwSave'), true, 'والنافذة بتقفل الحفظ: ' + await text('#cwWhy')); await page.click('#cwModal .modal-close');
  await collect(''); eq(await certificate(), ['محصّل', '90000.000000'], 'المستخلص محصّل بالكامل');
  await page.click('#oiTypes [data-type="all"]'); await soon(left, ['—', '10,000.00', '10,000.00'], 'وفاضل المحتجز بس');

  console.log('[السجل] الورقة بتفتح المستخلص، والإلغاء بسبب بيرجّع المتبقي');
  const codes = async () => (await texts('#plTable tbody .pl-code')).sort(), YEAR = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).slice(0, 4);
  await page.click('#oiLog'); await page.waitForSelector('#plTable tbody tr[data-src]'); eq([await codes(), await text('#plIn')], [[`CR-${YEAR}-00001`, `CR-${YEAR}-00002`], '90,000.00'], 'تحصيلين بترقيم متسلسل');
  const first = page.locator('#plTable tbody tr', { hasText: `CR-${YEAR}-00001` });
  await first.locator('.pl-view').click(); await page.waitForSelector('#pvDocs'); eq(await texts('#pvDocs tbody td'), ['مستخلص ' + cert.body.code, '30,000.50'], 'اتحصّل على إيه');
  await page.click('#pvDocs a'); await page.waitForURL(/\/client-certificates\?open=/); ok((await page.waitForSelector('.modal-overlay')) && (await page.innerText('.modal-overlay')).includes(cert.body.code), 'المستخلص اتفتح من الورقة');
  await page.goBack(); await page.waitForSelector('#plTable tbody tr[data-src]');
  await first.locator('.pl-cancel').click(); await page.waitForSelector('#pvReason'); eq(await page.isDisabled('#pvCancelSave'), true, 'السبب إلزامي'); await page.fill('#pvReason', 'شيك مرتد'); await page.click('#pvCancelSave'); await soon(codes, [`CR-${YEAR}-00002`], 'خرج من السارية');
  eq(await certificate(), ['محصّل جزئياً', '59999.500000'], 'المستخلص رجع محصّل جزئياً');
  await page.selectOption('#plStatus', 'cancelled'); await soon(async () => (await texts('#plTable tbody tr')).filter((t) => t.includes('ملغية') && t.includes('شيك مرتد')).length, 1, 'الملغي ظاهر بسببه (مفيش مسح)'); await page.selectOption('#plStatus', ''); await soon(codes, [`CR-${YEAR}-00002`], 'ورجوع للسارية');
  await staleReply(page, { name: 'السجل: رد حالة قديمة مايكتبش فوق الأحدث', match: '/api/v1/gl/payments-log', read: '#plTable',
    older: () => page.selectOption('#plStatus', 'cancelled'), newer: () => page.selectOption('#plStatus', '') });

  console.log('[«عرض فقط»] من غير أزرار تحصيل أو إلغاء');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' }); ok((await ctx2.request.post(url + '/api/auth/login', { data: { username: 'co_v', password: 'Data#User#2026' } })).ok(), 'دخول المشاهد');
  const p2 = await ctx2.newPage(); await p2.goto(url + '/app/receivables?tab=receivable'); await p2.waitForSelector(row);
  eq(await p2.locator('#btnNewReceipt, #btnNewPay, .oi-pay').count(), 0, 'مفيش تحصيل ولا دفع'); await p2.click('#oiLog'); await p2.waitForSelector('#plTable tbody tr[data-src]'); eq(await p2.locator('.pl-cancel').count(), 0, 'ولا إلغاء');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
