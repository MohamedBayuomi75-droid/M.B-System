// سجل بنود السلامة والجودة (9.1، DEC-0146): شاشة جديدة (مالهاش أصل قديم) — القسم في القايمة، والكروت، والفلاتر، والتسجيل، والتفاصيل،
// وتغيير الحالة، و**الإغلاق بدليل وملاحظة ومن شخص غير اللي فتح**، والسجل، ونطاق المشاريع لدور «سلامة وجودة».
// التشغيل: node tests-web/field-items-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار)
'use strict';
// تاريخ استحقاق دايمًا في المستقبل (كان ثابت 2026-12-10 وفشل بعد ما اليوم عدّى)
const FUTURE_DUE = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const path = require('path');
const { openWebApp } = require(path.join(__dirname, '../tests-merge/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, '../tests-merge/lib'));
// بيقرا الرد أول ما يوصل: لو الشاشة اتنقلت بعده، الـ body بيضيع (Network.getResponseBody)
// جسم رد الكتابة بيتحفظ في Node قبل ما يوصل للصفحة (نفس تصليح D-0001): Playwright أحيانًا بيضيّعه في CI
const BODIES = [];
async function captureBodies(page) {
  await page.context().route(/\/api\//, async (route) => {
    const rq = route.request();
    if (rq.method() === 'GET' || /\/auth\//.test(rq.url())) return route.continue();
    const resp = await route.fetch(); const text = await resp.text();
    BODIES.push({ rq, t: text }); if (BODIES.length > 300) BODIES.shift();
    return route.fulfill({ response: resp, body: text });
  });
}
function readResponse(page, pred) {
  return page.waitForResponse(pred).then(async (r) => {
    let body = null; const net = BODIES.find((y) => y.rq === r.request());
    try { body = net ? (net.t ? JSON.parse(net.t) : null) : await r.json(); } catch (e) { /* */ }
    // سباق: ممكن الاستجابة توصل قبل ما نص الجسم يتسجّل في BODIES (فلاك الـ CI) — نقرأه من الاستجابة نفسها
    for (let i = 0; body === null && i < 20; i++) {
      await page.waitForTimeout(100);
      const n2 = BODIES.find((y) => y.rq === r.request());
      if (n2 && n2.t) { try { body = JSON.parse(n2.t); } catch (e) { /* */ } }
      if (body === null) { try { body = await r.json(); } catch (e) { /* */ } }
    }
    return { status: () => r.status(), body };
  });
}

// صورة PNG صغيرة صالحة (1×1) للدليل
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }, { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  await captureBodies(page);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  // توكن الأدمن الحالي: من الواجهة القديمة في الأول، وبعدين من آخر طلب API عملته الصفحة نفسها (الشاشة الجديدة بتجدّد الجلسة)
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok0) => { const tok = tok0 || adminTok; return page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'Idempotency-Key': 'fi-e2e-' + Math.random().toString(36).slice(2) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok]); };
  // مستخدم «سلامة وجودة» على مشروع الشروق بس
  eq((await api('POST', '/api/users', { username: 'sq_ui', password: 'Data#User#2026', name: 'مسؤول السلامة', role: 'safetyQuality', projectScope: ['pA'] })).status, 201, 'مستخدم «سلامة وجودة» اتعمل');
  // دخوله من سياق طلبات منفصل (كوكي لوحده) — عشان مايلمسش جلسة الأدمن المفتوحة في المتصفح
  const { request } = require('playwright');
  const sqCtx = await request.newContext({ baseURL: url, ignoreHTTPSErrors: true });
  const sqTok = (await (await sqCtx.post('/api/auth/login', { data: { username: 'sq_ui', password: 'Data#User#2026' } })).json()).accessToken;
  ok(!!sqTok, 'دخول مستخدم «سلامة وجودة»');
  const sqApi = async (m, u, body) => { const r = await sqCtx.fetch(u, { method: m, headers: { Authorization: 'Bearer ' + sqTok, 'Idempotency-Key': 'fi-sq-' + Math.random().toString(36).slice(2) }, data: body || undefined }); let j = null; try { j = await r.json(); } catch (e) { /* */ } return { status: r.status(), body: j }; };

  console.log('[القايمة والقسم]');
  await page.goto(url + '/app/field-items'); await page.waitForSelector('#fiTable'); await settle(500);
  ok(await page.evaluate(() => [...document.querySelectorAll('.nav-sections a, .nav-sections button')].some((b) => /السلامة والجودة/.test(b.textContent))), 'قسم «السلامة والجودة» في القايمة');
  eq(await page.evaluate(() => [...document.querySelectorAll('#fiCards .stat-card')].map((c) => c.innerText.replace(/\s+/g, ' ').trim())), ['0 مفتوح / قيد التنفيذ', '0 مستني تحقق', '0 متأخر', '0 مقفول'], 'الكروت فاضية');

  console.log('[التسجيل من الشاشة]');
  await page.click('#btnAddItem'); await page.waitForSelector('#appModal #btnSaveItem'); await settle(300);
  eq(await page.evaluate(() => [...document.querySelectorAll('#fiFKind option')].filter((o) => !o.disabled).map((o) => o.value)), ['obs', 'incident', 'risk', 'inspection', 'car', 'ir', 'ncr', 'handover'], 'الأنواع المتاحة: كلها');
  await page.selectOption('#fiFProject', 'pA'); await page.fill('#fiFTitle', 'سقالة من غير حماية'); await page.selectOption('#fiFPriority', 'high'); await page.fill('#fiFDue', '2026-01-01');
  const [r1] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq(r1.status(), 400, 'الموعد قبل التاريخ: مرفوض'); await settle(300);
  await page.fill('#fiFDue', '');
  const [r2] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq(r2.status(), 201, 'اتسجّل'); await settle(600);
  ok(await page.evaluate(() => [...document.querySelectorAll('#fiTable tbody tr')].some((tr) => /OBS-\d{4}-00001/.test(tr.innerText) && /سقالة/.test(tr.innerText))), 'البند في الجدول برقمه');

  console.log('[الإغلاق بدليل ومن شخص تاني]');
  // بند فتحه مسؤول السلامة، والأدمن هو اللي يقفله
  const created = await sqApi('POST', '/api/v1/field-items', { kind: 'obs', projectId: 'pA', date: '2026-11-20', title: 'كابل مكشوف', priority: 'critical', dueDate: '2026-11-21' });
  eq(created.status, 201, 'مسؤول السلامة سجّل بند');
  const id = created.body.id;
  await page.goto(url + '/app/field-items'); await page.waitForSelector('#fiTable tbody tr'); await settle(500);
  ok(await page.evaluate(() => [...document.querySelectorAll('#fiCards .stat-card')].some((c) => /1 متأخر/.test(c.innerText.replace(/\s+/g, ' ')))), 'كارت «متأخر» بيعدّ البند');
  await page.click(`.btn-view-fi[data-id="${id}"]`); await page.waitForSelector('#fiNext'); await settle(300);
  await page.click('#fiNext .btn-to[data-to="pending_verification"]'); await page.waitForFunction(() => /مستني تحقق/.test(document.getElementById('fiStatusNow').textContent)); await settle(300);
  await page.fill('#fiNote', 'اتعزل الكابل');
  const [r3] = await Promise.all([page.waitForResponse((x) => /\/transition$/.test(x.url())), page.click('#fiNext .btn-to[data-to="closed"]')]);
  eq(r3.status(), 400, 'الإغلاق من غير دليل: مرفوض'); await settle(300);
  ok(/ارفع دليل الإغلاق/.test(await page.innerText('#fiDetailError')), 'رسالة «ارفع دليل الإغلاق»');
  await page.setInputFiles('#attUpload', { name: 'دليل.png', mimeType: 'image/png', buffer: PNG }); await page.waitForSelector('#attList li[data-id]'); await settle(300);
  await page.fill('#fiNote', 'اتعزل الكابل');
  const [r4] = await Promise.all([page.waitForResponse((x) => /\/transition$/.test(x.url())), page.click('#fiNext .btn-to[data-to="closed"]')]);
  eq(r4.status(), 201, 'اتقفل بالدليل ومن شخص تاني'); await settle(400);
  eq(await page.innerText('#fiStatusNow'), 'مقفول', 'الحالة «مقفول»');
  eq(await page.evaluate(() => [...document.querySelectorAll('#fiHistory tbody tr')].map((tr) => tr.children[2].innerText.trim())), ['اتسجّل', 'مفتوح ← مستني تحقق', 'اتقفل'], 'سجل التغييرات');
  ok(await page.evaluate(() => !document.getElementById('attUpload')), 'مفيش رفع على بند مقفول');
  // اللي فتح مايقفلش: بند الأدمن من الشاشة
  const mine = (await api('GET', '/api/v1/field-items?q=سقالة')).body.rows[0];
  await api('POST', `/api/v1/field-items/${mine.id}/transition`, { to: 'pending_verification', rev: mine.rev });
  const self = await api('POST', `/api/v1/field-items/${mine.id}/transition`, { to: 'closed', rev: mine.rev + 1, note: 'خلصت' });
  eq(self.body && self.body.message, 'الإغلاق لازم يكون من شخص غير اللي فتح البند', 'اللي فتح البند مايقفلوش');

  console.log('[نطاق المشاريع]');
  const sqList = (await sqApi('GET', '/api/v1/field-items')).body.rows.map((r) => r.project);
  ok(sqList.every((p) => p === 'مشروع الشروق'), 'مسؤول السلامة شايف مشروعه بس');
  eq((await sqApi('POST', '/api/v1/field-items', { kind: 'obs', projectId: 'pB', date: '2026-11-20', title: 'برّه النطاق' })).body.code, 'OUT_OF_PROJECT_SCOPE', 'مايسجّلش في مشروع برّه نطاقه');

  console.log('[9.2] الخطر والتفتيش من الشاشة');
  await page.click('#appModal .modal-close').catch(() => {}); await settle(200);
  await page.click('#btnAddItem'); await page.waitForSelector('#appModal #btnSaveItem'); await settle(200);
  await page.selectOption('#fiFKind', 'risk'); await settle(200);
  await page.selectOption('#fiFProject', 'pA'); await page.fill('#fiFTitle', 'العمل على ارتفاع'); await page.fill('#fiRiskActivity', 'صب سقف'); await page.fill('#fiRiskHazard', 'سقوط');
  await page.selectOption('#fiRiskL', { label: '4' }); await page.selectOption('#fiRiskI', { label: '5' }); await settle(100);
  ok(/الدرجة: 20 — حرج/.test(await page.innerText('#fiRiskScore')), 'الدرجة والمستوى بيتحسبوا وانت بتكتب (4 × 5 = 20 حرج)');
  const [rk] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq(rk.status(), 201, 'الخطر اتسجّل'); await settle(500);
  ok(await page.evaluate(() => [...document.querySelectorAll('#fiTable tbody tr')].some((tr) => /RSK-\d{4}-00001/.test(tr.innerText) && /حرجة/.test(tr.innerText))), 'الخطر في الجدول بأولوية «حرجة» تلقائي');
  await page.click('#btnAddItem'); await page.waitForSelector('#appModal #btnSaveItem'); await settle(200);
  await page.selectOption('#fiFKind', 'inspection'); await settle(300);
  eq(await page.evaluate(() => document.querySelectorAll('#fiChecklist .fi-check').length), 10, 'قايمة الفحص الافتراضية (10 بنود)');
  await page.selectOption('#fiFProject', 'pA'); await page.fill('#fiFTitle', 'تفتيش أسبوعي');
  await page.evaluate(() => { const rows = [...document.querySelectorAll('#fiChecklist .fi-check')]; rows.forEach((r, i) => { const s = r.querySelector('.fi-check-result'); s.value = i === 1 ? 'nok' : 'ok'; s.dispatchEvent(new Event('change')); }); });
  const [i1] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq(i1.status(), 400, '«مش مطابق» من غير ملاحظة: مرفوض'); await settle(300);
  await page.locator('#fiChecklist .fi-check .fi-check-note').nth(1).fill('حاجز ناقص');
  const [i2] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq(i2.status(), 201, 'التفتيش اتسجّل'); await settle(600);
  const insId = await page.evaluate(() => { const tr = [...document.querySelectorAll('#fiTable tbody tr')].find((x) => x.children[0] && /INS-\d{4}-00001/.test(x.children[0].innerText)); return tr && tr.getAttribute('data-id'); });
  await page.click(`.btn-view-fi[data-id="${insId}"]`); await page.waitForSelector('#fiChildren li'); await settle(200);
  ok(/OBS-\d{4}-\d{5} — ملاحظة ميدانية — السقالات والحواجز وحماية الحواف — مفتوح/.test(await page.innerText('#fiChildren')), 'بند «مش مطابق» فتح ملاحظة متابعة مربوطة');
  await page.click('#appModal .modal-close'); await settle(200);

  console.log('[9.3] إجراء تصحيحي من الخطر، والتحقق من الفعالية');
  const rskId = await page.evaluate(() => { const tr = [...document.querySelectorAll('#fiTable tbody tr')].find((x) => x.children[0] && /RSK-\d{4}-00001/.test(x.children[0].innerText)); return tr && tr.getAttribute('data-id'); });
  await page.click(`.btn-view-fi[data-id="${rskId}"]`); await page.waitForSelector('#btnNewCar'); await settle(200);
  await page.click('#btnNewCar'); await page.waitForSelector('#appModal #fiCar'); await settle(300);
  eq([await page.inputValue('#fiFKind'), await page.inputValue('#fiCarSource'), await page.inputValue('#fiFProject')], ['car', rskId, 'pA'], 'النوع والمصدر والمشروع جاهزين من الخطر');
  await page.fill('#fiCarAction', 'حزام أمان وخط حياة لكل عامل على ارتفاع');
  const [c1] = await Promise.all([readResponse(page, (x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq([c1.status(), c1.body.message], [400, 'الإجراء التصحيحي لازم يبقى ليه مسؤول وموعد'], 'من غير مسؤول وموعد: مرفوض'); await settle(300);
  await page.selectOption('#fiFOwner', { label: 'مسؤول السلامة' }); await page.fill('#fiFDue', FUTURE_DUE);
  const [c2] = await Promise.all([readResponse(page, (x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq(c2.status(), 201, 'الإجراء اتسجّل'); await settle(600);
  const carId = c2.body.id;
  ok(await page.evaluate((id) => /CAR-\d{4}-00001/.test(document.querySelector(`#fiTable tr[data-id="${id}"]`).innerText) && /من RSK-\d{4}-00001/.test(document.querySelector(`#fiTable tr[data-id="${id}"] .fi-src`).innerText), carId), 'الجدول بيبيّن رقم المصدر');
  await page.click(`.btn-view-fi[data-id="${carId}"]`); await page.waitForSelector('#fiCarInfo'); await settle(200);
  ok(/RSK-\d{4}-00001/.test(await page.innerText('#fiCarSourceLink')) && /لسه/.test(await page.innerText('#fiCarVerification')), 'التفاصيل: المصدر برابط، والتحقق لسه');
  await Promise.all([page.waitForResponse((x) => /\/transition$/.test(x.url())), page.click('#fiNext .btn-to[data-to="pending_verification"]')]); await page.waitForSelector('#fiVerify'); await settle(200);
  await page.selectOption('#fiVerifyResult', 'not_effective'); await page.fill('#fiVerifyNote', 'عامل من غير حزام');
  await Promise.all([page.waitForResponse((x) => /\/verify$/.test(x.url())), page.click('#btnVerify')]); await settle(300);
  ok((await page.innerText('#fiStatusNow')) === 'قيد التنفيذ' && /مش فعّال/.test(await page.innerText('#fiCarVerification')), '«مش فعّال» رجّع الإجراء «قيد التنفيذ»');
  await page.click('#appModal .modal-close'); await settle(200);
  // الخطر مايتقفلش والإجراء مفتوح؛ وبعد «فعّال» والإغلاق من شخص تاني بيتقفل
  let car = (await api('GET', `/api/v1/field-items/${carId}`)).body;
  car = (await api('POST', `/api/v1/field-items/${carId}/transition`, { to: 'pending_verification', rev: car.rev })).body;
  car = (await sqApi('POST', `/api/v1/field-items/${carId}/verify`, { result: 'effective', rev: car.rev, note: 'كل العمال بحزام' })).body;
  await sqCtx.post(`/api/attachments?collection=safety.items&recordId=${carId}`, { headers: { Authorization: 'Bearer ' + sqTok }, multipart: { file: { name: 'دليل.png', mimeType: 'image/png', buffer: PNG } } });
  let rsk = (await api('GET', `/api/v1/field-items/${rskId}`)).body;
  rsk = (await api('POST', `/api/v1/field-items/${rskId}/transition`, { to: 'pending_verification', rev: rsk.rev })).body;
  await sqCtx.post(`/api/attachments?collection=safety.items&recordId=${rskId}`, { headers: { Authorization: 'Bearer ' + sqTok }, multipart: { file: { name: 'دليل.png', mimeType: 'image/png', buffer: PNG } } });
  eq((await sqApi('POST', `/api/v1/field-items/${rskId}/transition`, { to: 'closed', rev: rsk.rev, note: 'ن' })).body.message, 'فيه 1 إجراء تصحيحي مربوط لسه مفتوح', 'الخطر مايتقفلش والإجراء مفتوح');
  eq((await sqApi('POST', `/api/v1/field-items/${carId}/transition`, { to: 'closed', rev: car.rev, note: 'اتأكدنا' })).body.status, 'closed', 'الإجراء اتقفل بعد «فعّال»');
  await page.click(`.btn-view-fi[data-id="${rskId}"]`); await page.waitForSelector('#fiChildren li'); await settle(200);
  ok(/CAR-\d{4}-00001 — إجراء تصحيحي — .* — مقفول/.test(await page.innerText('#fiChildren')), 'الخطر بيبيّن إجراءه وحالته');
  await page.click('#appModal .modal-close'); await settle(200);

  console.log('[9.4] طلب فحص مرفوض بيفتح عدم مطابقة');
  await page.click('#btnAddItem'); await page.waitForSelector('#appModal #btnSaveItem'); await settle(200);
  await page.selectOption('#fiFKind', 'ir'); await settle(200);
  await page.selectOption('#fiFProject', 'pA'); await page.fill('#fiFTitle', 'فحص شدة عمود'); await page.fill('#fiIrElement', 'شدة العمود C3');
  await page.selectOption('#fiIrResult', 'rejected');
  const [q1] = await Promise.all([readResponse(page, (x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq([q1.status(), q1.body.message], [400, 'اكتب ملاحظات الفحص'], '«مرفوض» من غير ملاحظات: مرفوض'); await settle(300);
  await page.fill('#fiIrNote', 'الشدة مش رأسية');
  const [q2] = await Promise.all([readResponse(page, (x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq(q2.status(), 201, 'طلب الفحص اتسجّل'); await settle(600);
  const irId = q2.body.id;
  await page.click(`.btn-view-fi[data-id="${irId}"]`); await page.waitForSelector('#fiChildren li'); await settle(200);
  ok(/مرفوض/.test(await page.innerText('#fiIrInfo')) && /NCR-\d{4}-00001 — عدم مطابقة — عدم مطابقة: شدة العمود C3 — مفتوح/.test(await page.innerText('#fiChildren')), 'الطلب بيبيّن النتيجة وعدم المطابقة المربوطة');
  await page.click('#fiChildren li a'); await page.waitForSelector('#fiNcrInfo'); await settle(200);
  ok(/IR-\d{4}-00001/.test(await page.innerText('#fiNcrSourceLink')) && /القرار: لسه/.test(await page.innerText('#fiNcrInfo')) && await page.isVisible('#btnNewCar'), 'عدم المطابقة: رابط الطلب، والقرار لسه، وتقدر تفتح منها إجراء تصحيحي');
  await page.click('#appModal .modal-close'); await settle(200);

  console.log('[9.5] محضر الاستلام بملاحظاته، والتحذير في مسار المشروع');
  await page.click('#btnAddItem'); await page.waitForSelector('#appModal #btnSaveItem'); await settle(200);
  await page.selectOption('#fiFKind', 'handover'); await settle(200);
  await page.selectOption('#fiFProject', 'pA'); await page.fill('#fiFTitle', 'الاستلام الابتدائي'); await page.selectOption('#fiHoType', 'preliminary'); await page.selectOption('#fiHoResult', 'accepted_with_remarks');
  await page.click('#fiAddRemark'); await page.locator('#fiRemarks .fi-remark-text').nth(0).fill('تشطيب الدرج'); await page.locator('#fiRemarks .fi-remark-sev').nth(0).selectOption('major');
  await page.click('#fiAddRemark'); await page.locator('#fiRemarks .fi-remark-text').nth(1).fill('دهان باب المدخل');
  const [h1] = await Promise.all([readResponse(page, (x) => /\/api\/v1\/field-items$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnSaveItem')]);
  eq(h1.status(), 201, 'المحضر اتسجّل'); await settle(600);
  const hoId = h1.body.id;
  await page.click(`.btn-view-fi[data-id="${hoId}"]`); await page.waitForSelector('#fiChildren li'); await settle(200);
  ok(/الملاحظات: 2 \(1 مهمة\)/.test(await page.innerText('#fiHoInfo')) && (await page.$$('#fiChildren li')).length === 2, 'المحضر: ملاحظتين (1 مهمة) واتفتحلهم بنود متابعة');
  await page.click('#appModal .modal-close'); await settle(200);
  // البرنامج القديم: خطوة «تسليم المشروع الابتدائي» بتحذّر (والإلغاء مابيعلّمش)
  await page.goto(url + '/legacy/'); await page.waitForFunction(() => typeof DATA !== 'undefined' && window.WebSync && WebSync._state.meta && typeof pwHandoverGuard === 'function', null, { timeout: 30000 });
  const guard = page.evaluate(() => pwHandoverGuard({ id: 'pA' }, 'prelim_hand'));
  await page.waitForSelector('#appConfirmModal'); const warnText = await page.innerText('#appConfirmModal .modal-body');
  ok(/فيه 1 ملاحظة مهمة من محضر الاستلام الابتدائي \(HO-\d{4}-00001\) لسه مفتوحة/.test(warnText), 'تحذير قبل خطوة التسليم: ملاحظة مهمة مفتوحة');
  await page.click('#appConfirmModal [data-c="0"]'); eq(await guard, false, 'الإلغاء: الخطوة ماتتعلّمش');
  await settle(300);
  eq(await page.evaluate(() => pwHandoverGuard({ id: 'pA' }, 'tech_inspect')), true, 'الخطوات التانية من غير فحص');
  const guard2 = page.evaluate(() => pwHandoverGuard({ id: 'pA' }, 'final_hand'));
  await page.waitForSelector('#appConfirmModal'); ok(/مفيش محضر استلام النهائي/.test(await page.innerText('#appConfirmModal .modal-body')), 'التسليم النهائي من غير محضر: تحذير');
  await page.click('#appConfirmModal [data-c="1"]'); eq(await guard2, true, 'التأكيد: الخطوة بتتعلّم (تحذير مش منع)');
  await page.goto(url + '/app/field-items'); await page.waitForSelector('#fiTable'); await settle(500);

  console.log('[الفلاتر]');
  await page.selectOption('#fiStatus', 'closed'); await settle(600);
  eq(await page.evaluate(() => [...document.querySelectorAll('#fiTable tbody tr')].map((tr) => tr.children[0].innerText.trim()).sort()), ['CAR-2026-00001', 'OBS-2026-00002'], 'فلتر الحالة (المقفول: الملاحظة والإجراء)');
  await page.click('#fiClear'); await settle(300); await page.fill('#fiSearch', 'سقالة'); await settle(700);
  eq(await page.evaluate(() => document.querySelectorAll('#fiTable tbody tr[data-id]').length), 1, 'البحث');
  console.log('[9.6] تقرير المشروع');
  await page.click('#fiClear'); await settle(300);
  await page.click('#btnReport'); await page.waitForSelector('#fiRepRows'); await settle(400);
  const repApi = (await api('GET', '/api/v1/field-items/report')).body;
  eq(await page.evaluate(() => document.querySelector('#fiRepCards .stat-card .num').innerText.trim()), String(repApi.totals.total), 'كارت الإجمالي = التقرير من السيرفر');
  eq(await page.evaluate(() => document.querySelectorAll('#fiRepKinds tbody tr').length), repApi.byKind.length, 'صف لكل نوع');
  ok(await page.evaluate(() => [...document.querySelectorAll('#fiRepRows tbody tr')].some((tr) => /مشروع الشروق/.test(tr.children[0].innerText) && tr.children[1].innerText.trim() === 'محضر استلام')), 'صف المشروع × النوع (محضر استلام في مشروع الشروق)');
  await page.selectOption('#fiRepProject', 'pB'); await settle(600);
  ok(await page.evaluate(() => [...document.querySelectorAll('#fiRepRows tbody tr')].every((tr) => /برج النيل/.test(tr.children[0].innerText))), 'فلتر المشروع');
  await page.click('#btnReport'); await page.waitForSelector('#fiTable'); await settle(300);
  ok(await page.isVisible('#btnAddItem'), 'الرجوع للسجل');
  eq(errors.filter((e) => !/status of 400/.test(e)), [], 'من غير أخطاء (غير الرفض المقصود)');
  await sqCtx.dispose(); await browser.close();
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
