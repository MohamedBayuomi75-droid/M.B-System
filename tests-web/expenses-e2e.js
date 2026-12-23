// المصروفات (المجموعة 6) وتكاليف المواقع (المجموعة 5): تبويبات /expenses واختيار البنود، ونافذة الإدخال، وتبويب العُهد في /costs.
// التشغيل: node tests-web/expenses-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2) + Date.now() }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, adminTok]);
  const codes = () => page.$$eval('#gxAccount option[value]:not([value=""])', (x) => x.map((o) => o.textContent.trim().slice(0, 4)));
  const openTab = async (id) => { await page.click('#expTab-' + id); await page.click('#btnAddGx'); await page.waitForSelector('#gxModal'); };
  const close = () => page.click('#gxModal .modal-close');

  for (const u of ['/api/v1/gl/accounts/load-template', '/api/v1/gl/expense-items/sync', '/api/v1/gl/cost-centers/sync-projects']) ok((await api('POST', u)).status < 300, 'تجهيز ' + u.split('/').pop());
  const accounts = (await api('GET', '/api/v1/gl/accounts')).body;
  const a1212 = (accounts.rows || accounts.accounts || accounts).find((a) => a.code === '1212');
  eq((await api('POST', '/api/v1/gl/treasuries', { code: 'CUST-1', name: 'عُهدة موقع الشروق', kind: 'custody', accountId: a1212.id, custodian: 'سامي المشرف' })).status, 201, 'عُهدة على 1212');

  console.log('[المصروفات] ستة تبويبات من غير أرشيف ولا عُهد ولا ملخص');
  await page.goto(url + '/app/expenses'); await page.waitForSelector('#gxStats', { timeout: 20000 });
  eq(await page.$$eval('[role="tab"]', (x) => x.map((t) => t.id.replace('expTab-', ''))), ['all', 'office', 'payroll', 'tenders', 'finance', 'recurring'], 'التبويبات');
  eq(await page.$$eval('#expSummary, #exCenterTable, #gxRecurringTable', (x) => x.length), 0, 'مفيش جداول متكدسة');
  await page.click('#btnGxTree'); await page.waitForSelector('#gxTreePanel');
  eq(await page.$$eval('#gxTable', (x) => x.length), 0, 'الشجرة بدل الجدول');
  await page.click('#btnGxTree'); await page.waitForSelector('#gxTable');

  console.log('[المصروفات] البنود حسب التبويب');
  await openTab('all');
  let c = await codes();
  ok(c.length > 20 && c.every((x) => x.startsWith('6')), 'الكل: المجموعة 6 بس', c);
  ok(['6111', '6114', '6124', '6127', '6135', '6412', '6515'].every((x) => c.includes(x)), 'مفيش حسابات مختفية', c);
  eq(await page.$$eval('#gxPay [data-pay="sites"], #gxEquipment, #gxSplit', (x) => x.length), 0, 'من غير عُهدة موقع ولا معدة');
  await close();
  for (const [tab, re] of [['office', /^61[23]/], ['payroll', /^611/], ['tenders', /^62/], ['finance', /^6[45]/]]) {
    await openTab(tab);
    c = await codes();
    ok(c.length > 0 && c.every((x) => re.test(x)), 'بنود تبويب ' + tab, c);
    await close();
  }
  await openTab('payroll');
  await page.fill('#gxSearch', '6111'); await page.waitForSelector('#gxAutoNote');
  ok((await page.innerText('#gxAutoNote')).includes('مسيّر الرواتب'), 'تنبيه المسيّر');
  await close();
  await openTab('tenders');
  await page.fill('#gxSearch', '6211');
  ok(await page.waitForSelector('#gxTender'), 'خانة المناقصة');
  await close();

  console.log('[المصروفات] حفظ بمرفق');
  await openTab('office');
  await page.fill('#gxSearch', '6135'); await page.waitForSelector('#gxEquipment');
  await page.fill('#gxSearch', '6121');
  eq(await page.$$eval('#gxEquipment', (x) => x.length), 0, 'المعدة للسيارات الإدارية بس');
  ok((await page.textContent('#gxTreasury')).includes('المتاح'), 'الرصيد المتاح ظاهر');
  eq(await page.innerText('#gxFileName'), 'لم يتم اختيار ملف', 'زر الرفع بالعربي');
  await page.setInputFiles('#gxFile', { name: 'receipt.png', mimeType: 'image/png', buffer: PNG });
  await page.fill('#gxDesc', 'إيجار المقر'); await page.fill('#gxAmount', '1250.5');
  await page.click('#gxPay [data-pay="bank"]');
  const uploaded = page.waitForResponse((x) => /\/api\/attachments\?/.test(x.url()) && x.request().method() === 'POST');
  const [saved] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/general-expenses$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGxSave')]);
  const sv = await saved.json();
  eq([saved.status(), sv.total, sv.payMethod, sv.accountCode], [201, '1250.500000', 'bank', '6121'], 'اتحفظ مسودة');
  eq((await uploaded).status(), 201, 'المرفق اترفع مع الحفظ');
  await page.waitForSelector('#gxDetail'); await page.click('#gxDetail .modal-close');

  console.log('[المصاريف الدورية]');
  await page.click('#expTab-recurring'); await page.waitForSelector('#gxRecurringTable');
  ok(await page.$('#btnGxrGen'), 'زرار توليد مسودات الشهر');

  console.log('[التكاليف] العُهد');
  await page.goto(url + '/app/costs'); await page.waitForSelector('#expTab-custody', { timeout: 20000 });
  await page.click('#expTab-custody'); await page.waitForSelector('[data-custody="1212"]');
  ok((await page.textContent('[data-custody="1212"]')).includes('عُهدة موقع الشروق'), 'العُهدة ظاهرة');
  ok(await page.$('[data-custody="1212"] .gx-cust-avail'), 'الرصيد المتاح');
  eq(await page.$$eval('.toast.show, .err', (x) => x.filter((e) => e.textContent.includes('المصروف غير موجود')).length), 0, 'من غير رسالة خطأ');
  await page.click('.gx-cust-spend'); await page.waitForSelector('#gxModal');
  eq(await page.getAttribute('#gxPay [data-pay="sites"]', 'aria-pressed'), 'true', 'الدفع من العُهدة');
  ok((await page.textContent('#gxTreasury')).includes('عُهدة موقع الشروق'), 'العُهدة مختارة');
  await close();

  console.log('[التكاليف] إضافة تكلفة موقع');
  await page.click('#btnAddGx'); await page.waitForSelector('#gxModal');
  c = await codes();
  ok(c.every((x) => x.startsWith('5')) && ['5111', '5132', '5141', '5151', '5217'].every((x) => c.includes(x)), 'كل فروع المجموعة 5', c);
  await page.fill('#gxSearch', '5151');
  await page.fill('#gxDesc', 'نقل ومشال'); await page.fill('#gxAmount', '300');
  await page.click('#btnGxSave');
  ok(await page.$('#gxModal'), 'المشروع إلزامي');
  await page.selectOption('#gxCc', { index: 1 });
  const [cost] = await Promise.all([page.waitForResponse((x) => /\/api\/v1\/general-expenses$/.test(x.url()) && x.request().method() === 'POST'), page.click('#btnGxSave')]);
  eq([cost.status(), (await cost.json()).accountCode], [201, '5151'], 'اتحفظت التكلفة');
  await page.waitForSelector('#gxDetail'); await page.click('#gxDetail .modal-close');
  await page.click('#expTab-gx'); await page.waitForSelector('#gxTable');
  eq(await page.$$eval('#gxTable tbody tr[data-gx]', (x) => x.length), 1, 'سندات التكاليف فيها المجموعة 5 بس');
  await page.click('#expTab-projects'); await page.waitForSelector('#costKinds');
  ok(true, 'تكلفة المشاريع في تبويبها');

  console.log('[عرض فقط]');
  eq((await api('POST', '/api/users', { username: 'ex_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  const p2err = []; p2.on('console', (m) => { if (m.type() === 'error') p2err.push(m.text()); });
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'ex_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForURL((u) => !u.pathname.includes('login'), { timeout: 30000 });
  await p2.goto(url + '/app/expenses'); await p2.waitForSelector('#gxStats', { timeout: 20000 });
  ok(await p2.$('#btnAddGx:disabled'), 'مفيش إضافة');
  ok(!p2err.some((x) => /40[0-9]/.test(x)), 'مفيش أخطاء طلبات في الكونسول', p2err);
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
