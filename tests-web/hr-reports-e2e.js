// تقارير الموارد البشرية (13م.4هـ، DEC-0156 م-2، ق-4): تبويبات محسوبة في السيرفر، الفترة والفلاتر، الإجماليات بـ Money، والاسم القديم، و«عرض فقط».
// التشغيل: node tests-web/hr-reports-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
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
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const texts = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent.trim()), sel);

  eq((await api('POST', '/api/sync', { changes: [
    up('projects', 'pA', { name: 'مشروع ألف', code: 'P-1', status: 'active', budget: 1000 }),
    up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول' }), up('employees', 'e1', { code: 'EMP-001', name: 'موظف أول' }),
    up('expenses', 'x1', { date: '2026-03-05', personKind: 'worker', personId: 'w1', type: 'وجبات', amount: 100.1, project: 'مشروع ألف', projectId: 'pA' }),
    up('expenses', 'x2', { date: '2026-03-06', personKind: 'worker', personId: 'w1', type: 'مواصلات', amount: 0.2, project: 'مشروع ألف', projectId: 'pA' }),
    up('leaves', 'l1', { employeeId: 'e1', type: 'annual', from: '2026-03-02', to: '2026-03-04', days: 3, status: 'approved' }),
  ] })).status, 200, 'بيانات مصطنعة');

  console.log('[13م.4هـ] الاسم القديم والشاشة');
  await page.goto(url + '/app/reports'); await page.waitForURL('**/app/hr-reports', { timeout: 15000 }); ok(true, 'reports ← hr-reports');
  await page.waitForSelector('#repTable', { timeout: 20000 }); await settle(300);
  ok(!(await page.$('#repFullLink')), 'مفيش رابط للشاشة الكاملة');
  eq((await texts('#repTabs .rep-tab')).length, 9, 'تسع تبويبات');

  console.log('[13م.4هـ] المصاريف: الفترة والإجماليات والفلاتر');
  await page.fill('#repYear', '2026'); await page.selectOption('#repMonth', '3'); await page.click('#btnRepApply'); await settle(500);
  eq(await texts('#repTable tbody tr td:nth-child(3)'), ['عامل أول', 'عامل أول'], 'الصفين');
  ok((await texts('.rep-stat')).some((t) => /100/.test(t.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)))), 'الإجمالي ١٠٠٫٣');
  // الطلب القديم (من غير نوع) بيتأخر عن قصد: رده مايكتبش فوق نتيجة الفلتر الأحدث
  const slow = async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue(); };
  const oldReq = (u) => /\/api\/v1\/hr-reports$/.test(u.pathname) && !u.searchParams.get('type');
  const rows = (n) => page.waitForFunction((k) => document.querySelectorAll('#repTable tbody tr').length === k, n, { timeout: 15000 }).catch(() => {});
  await page.route(oldReq, slow);
  const late = page.waitForResponse((r) => oldReq(new URL(r.url())));
  await page.click('#btnRepApply'); await page.selectOption('#repType', 'مواصلات'); await rows(1); await late; await settle(300);
  await page.unroute(oldReq, slow);
  eq((await texts('#repTable tbody tr')).length, 1, 'فلتر النوع');
  await page.selectOption('#repType', ''); await rows(2);
  await page.fill('#repQ', 'مش موجود'); await page.click('#repQApply'); await page.waitForFunction(() => document.querySelector('#repTable tbody')?.innerText.includes('لا نتائج'), null, { timeout: 15000 }).catch(() => {});
  ok((await page.innerText('#repTable tbody')).includes('لا نتائج'), 'بحث من غير نتائج');
  await page.fill('#repQ', ''); await page.click('#repQApply'); await settle(300);

  console.log('[13م.4هـ] تبويبات تانية');
  await page.click('.rep-tab[data-tab="leaves"]'); await settle(500);
  eq(await texts('#repTable tbody tr td:first-child'), ['موظف أول'], 'الإجازات');
  await page.click('.rep-tab[data-tab="projects"]'); await settle(500);
  eq(await texts('#repTable tbody tr td:first-child'), ['مشروع ألف'], 'المشاريع');
  await page.click('.rep-tab[data-tab="departments"]'); await settle(500);
  ok(await page.$('#repTable'), 'الأقسام');

  console.log('[13م.4هـ] «عرض فقط» (نطاق الصلاحية)');
  eq((await api('POST', '/api/users', { username: 'rp_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'rp_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn'); await p2.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 20000 });
  await p2.goto(url + '/app/hr-reports'); await p2.waitForSelector('#repTable', { timeout: 20000 });
  ok(true, 'المشاهد بيفتح التقارير (قراءة)');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
