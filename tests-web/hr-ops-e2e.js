// حركة ونقل الموارد وتقييم الأداء (13م.4ب، DEC-0156 م-2): أمر النقل من الشاشة الجديدة بيغيّر مشروع المورد (والواجهة القديمة شايفاه)،
// والتقييم بمجموعه في القسم الصح، والحذف، و«عرض فقط». التشغيل: node tests-web/hr-ops-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  page.on('dialog', (d) => d.accept());
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const texts = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent.trim()), sel);

  eq((await api('POST', '/api/sync', { changes: [
    up('projects', 'pA', { name: 'مشروع ألف' }), up('projects', 'pB', { name: 'مشروع باء' }),
    up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', project: 'مشروع ألف', projectId: 'pA' }),
    up('drivers', 'd1', { code: 'DRV-001', name: 'سواق أول', status: 'active' }),
    up('employees', 'e1', { code: 'EMP-001', name: 'موظف أول', status: 'active' }),
    up('equipment', 'q1', { code: 'EQ-001', typeLabel: 'لودر', status: 'active', project: 'مشروع باء', projectId: 'pB' }),
    up('resourceTransfers', 'old1', { kind: 'equipment', refId: 'q1', date: '2026-02-01', fromProject: 'مشروع ألف', toProject: 'مشروع باء', reason: 'صيانة' }),
    up('performanceReviews', 'r1', { kind: 'worker', personId: 'w1', date: '2026-03-01', commitment: 8, attendanceScore: 9, productivity: 7, quality: 6, managerScore: 7, violations: 2 }),
  ] })).status, 200, 'بيانات مصطنعة');

  console.log('[13م.4ب] حركة ونقل الموارد');
  await page.goto(url + '/app/transfers'); await page.waitForSelector('#trTable', { timeout: 20000 }); await settle(300);
  eq(await page.innerText('#trCount'), '1', 'عدد الأوامر');
  eq(await texts('#trTable tbody tr td:nth-child(3)'), ['لودر'], 'اسم المعدة (typeLabel)');
  await page.click('#btnAddTransfer'); await page.waitForSelector('#trModal');
  await page.selectOption('#trRef', 'w1'); await settle(150);
  eq(await page.inputValue('#trFrom'), 'مشروع ألف', '«من مشروع» = مشروع المورد الحالي');
  await page.click('#btnSaveTr'); await settle(300);
  ok(await page.$('#trModal'), 'من غير مشروع وجهة مابيتحفظش');
  await page.fill('#trTo', 'مشروع باء'); await page.selectOption('#trDrv', 'd1'); await page.fill('#trReason', 'مشروع جديد');
  await Promise.all([page.waitForResponse((x) => x.url().endsWith('/api/v1/transfers') && x.request().method() === 'POST'), page.click('#btnSaveTr')]); await settle(500);
  ok(!(await page.$('#trModal')), 'النافذة اتقفلت');
  eq(await page.innerText('#trCount'), '2', 'أمر جديد');
  const row = await page.innerText('#trTable tbody tr:first-child');
  ok(row.includes('عامل أول') && row.includes('مشروع باء') && row.includes('سواق أول'), 'الصف الجديد أول (الأحدث)', row);
  const w1 = (await api('GET', '/api/v1/workers/w1')).body;
  eq([w1.project, w1.projectId], ['مشروع باء', 'pB'], 'مشروع العامل اتغيّر');
  await page.selectOption('#trFilterKind', 'equipment'); await page.click('#trApply'); await settle(400);
  eq(await page.innerText('#trCount'), '1', 'فلتر النوع');
  await page.selectOption('#trFilterKind', ''); await page.fill('#trSearch', 'صيانه'); await page.press('#trSearch', 'Enter'); await settle(400);
  eq(await page.innerText('#trCount'), '1', 'البحث (smartMatch)');
  await page.click('.btn-del-tr[data-id="old1"]'); await settle(500);
  eq(await page.innerText('#trCount'), '0', 'الحذف');

  console.log('[13م.4ب] الواجهة القديمة شايفة النقل');
  await page.goto(url + '/app/'); await page.evaluate(() => window.__loadData()); await page.waitForFunction(() => typeof DATA !== 'undefined' && (DATA.resourceTransfers || []).some((t) => t.refId === 'w1') && (DATA.workers || []).some((w) => w.id === 'w1' && w.project === 'مشروع باء'), null, { timeout: 15000 });
  ok(true, 'resourceTransfers والمشروع الجديد في DATA');
  adminTok = await page.evaluate(() => WebSession.token());

  console.log('[13م.4ب] تقييم الأداء');
  await page.goto(url + '/app/performance'); await page.waitForSelector('[data-pf-section="worker"]', { timeout: 20000 }); await settle(300);
  eq(await texts('[data-pf-stat] .num'), ['0', '1', '0', '0'], 'الكروت الأربعة');
  eq(await texts('[data-pf-section="worker"] .pf-score'), ['35'], 'المجموع = 8+9+7+6+7−2');
  await page.click('.btn-add-perf-kind[data-kind="employee"]'); await page.waitForSelector('#pfModal');
  eq(await page.inputValue('#pfKind'), 'employee', 'الفئة من زرار القسم');
  eq([await page.inputValue('#pfCommit'), await page.inputValue('#pfProd'), await page.inputValue('#pfViol')], ['8', '7', '0'], 'نفس القيم الافتراضية');
  await page.selectOption('#pfPerson', 'e1'); await page.fill('#pfViol', '1');
  await Promise.all([page.waitForResponse((x) => x.url().endsWith('/api/v1/performance') && x.request().method() === 'POST'), page.click('#btnSavePf')]); await settle(500);
  eq(await texts('[data-pf-section="employee"] .pf-score'), ['36'], 'تقييم الموظف: 8+8+7+7+7−1');
  await page.click('[data-pf-section="employee"] .btn-del-perf'); await settle(500);
  eq(await texts('[data-pf-stat] .num'), ['0', '1', '0', '0'], 'الحذف');

  console.log('[13م.4ب] الصلاحيات: «عرض فقط»');
  eq((await api('POST', '/api/users', { username: 'ho_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  const p2err = []; p2.on('console', (m) => { if (m.type() === 'error') p2err.push(m.text()); });
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'ho_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForTimeout(1500);
  await p2.goto(url + '/app/performance'); await p2.waitForSelector('[data-pf-section="worker"]', { timeout: 20000 }); await p2.waitForTimeout(300);
  ok(await p2.$('#btnAddPerf:disabled') && await p2.$('.btn-del-perf:disabled'), 'التقييم: مفيش إضافة ولا حذف');
  await p2.goto(url + '/app/transfers'); await p2.waitForSelector('#trTable', { timeout: 20000 }); await p2.waitForTimeout(300);
  ok(await p2.$('#btnAddTransfer:disabled') && await p2.$('.btn-del-tr:disabled'), 'النقل: مفيش أمر ولا حذف');
  ok(!p2err.some((x) => /40[0-9]/.test(x)), 'مفيش أخطاء طلبات في الكونسول', p2err);
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
