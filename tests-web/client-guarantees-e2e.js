// خطابات ضمان العملاء (13م.6هـ، DEC-0156 م-4): إصدار بترقيم GR، «منتهي» محسوبة، تجديد بسجل، تحرير نهائي، إلغاء بسبب بدل الحذف، و«عرض فقط». بيانات تجريبية بس.
// التشغيل: node tests-web/client-guarantees-e2e.js (build للسيرفر والواجهة + PostgreSQL).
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
  const texts = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent.trim()), sel);
  const pick = async (id, text) => { const box = page.locator(`mb-select:has(#${id})`); await box.locator('.mbs-tr').click(); await box.locator('.mbs-sb input').fill(text); await box.locator('.mbs-opt', { hasText: text }).first().click(); };
  const day = (o) => new Date(Date.now() + o * 86400000).toISOString().slice(0, 10);

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('projects', 'pA', { name: 'مشروع ألف', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  const cv = await api('POST', '/api/users', { username: 'ga_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' }); eq(cv.status, 201, 'مستخدم «عرض فقط»');
  const old = await api('POST', '/api/v1/client-guarantees', { customerId: 'cu1', projectId: 'pA', type: 'ضمان حسن تنفيذ', amount: '20000', issueDate: day(-300), expiryDate: day(-5) });
  eq(old.status, 201, 'ضمان انتهى تاريخه (من API)');

  console.log('[13م.6هـ] الشاشة وإنشاء ضمان');
  await page.goto(url + '/app/client-guarantees'); await page.waitForSelector('#gaTable', { timeout: 20000 }); await settle(300);
  eq(await texts('.ga-eff'), ['منتهي'], '«منتهي» محسوبة من التاريخ');
  await page.click('#btnNewGar'); await page.waitForSelector('#gaModal');
  await pick('gafCust', 'عميل تجريبي'); await pick('gafProj', 'مشروع ألف');
  await page.fill('#gafLetter', 'LG-77'); await page.fill('#gafIssuer', 'بنك تجريبي'); await page.fill('#gafAmount', '50000.5'); await page.fill('#gafExpiry', day(20));
  await page.click('#btnSaveGar'); await page.waitForSelector('#gaTable tbody tr:nth-child(2)'); await page.waitForFunction(() => document.querySelector('#gaSoon')?.textContent.trim() === '1', null, { timeout: 15000 }).catch(() => undefined);
  const codes = await texts('#gaTable tbody tr td:first-child');
  eq(codes.length, 2, 'ضمانين'); ok(codes.some((c) => /^GR-\d{4}-00002$/.test(c)), 'رقم GR بدون فجوات: ' + codes.join(','));
  ok(/\(باقي \d+ يوم\)/.test(await page.innerText('#gaTable')), 'تنبيه قرب الانتهاء');
  eq((await page.innerText('#gaSoon')).trim(), '1', 'عداد قرب الانتهاء');

  console.log('[13م.6هـ] تجديد ثم تحرير');
  await page.click(`[data-ga="${old.body.id}"] .btn-ga-renew`); await page.waitForSelector('#gaActModal');
  await page.fill('#gaaDate', day(120)); await page.fill('#gaaNote', 'تمديد'); await page.click('#btnGaAct'); await settle(900);
  const det = (await api('GET', '/api/v1/client-guarantees/' + old.body.id)).body;
  eq(det.effectiveStatus, 'ساري', 'بقى ساري بعد التجديد'); eq(det.renewals.length, 1, 'سجل تجديد واحد');
  await page.click(`[data-ga="${old.body.id}"] .btn-ga-release`); await page.waitForSelector('#gaActModal'); await page.click('#btnGaAct'); await settle(900);
  eq((await api('GET', '/api/v1/client-guarantees/' + old.body.id)).body.status, 'محرَّر', 'محرَّر');
  eq((await page.$$(`[data-ga="${old.body.id}"] .btn-ga-renew`)).length, 0, 'المحرَّر من غير إجراءات');

  console.log('[13م.6هـ] إلغاء بسبب بدل الحذف');
  const newId = (await api('GET', '/api/v1/client-guarantees?status=ساري')).body.items[0].id;
  void answer(page, 'إدخال خطأ');
  await page.click(`[data-ga="${newId}"] .btn-ga-cancel`); await settle(1000);
  const cn = (await api('GET', '/api/v1/client-guarantees/' + newId)).body;
  eq(cn.status, 'ملغي', 'ملغي'); eq(cn.cancelReason, 'إدخال خطأ', 'السبب محفوظ');
  eq((await texts('#gaTable tbody tr td:first-child')).length, 2, 'الصف لسه موجود (مفيش مسح)');

  await staleReply(page, { name: 'خطابات الضمان: رد حالة قديمة مايكتبش فوق الأحدث', match: '/api/v1/client-guarantees', read: '#gaTable',
    older: () => page.selectOption('#gaStatus', 'ملغي'), newer: () => page.selectOption('#gaStatus', 'محرَّر') });

  console.log('[13م.6هـ] «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'ga_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn'); await p2.waitForTimeout(1500);
  await p2.goto(url + '/app/client-guarantees'); await p2.waitForTimeout(2500);
  const denied = (await p2.$('#gaTable')) === null || (await p2.$eval('#btnNewGar', (b) => b.disabled).catch(() => true));
  ok(denied, 'المشاهد من غير صلاحية إضافة (الصفحة مقفولة أو الزر معطّل)');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
