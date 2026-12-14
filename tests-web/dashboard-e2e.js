// اللوحة التنفيذية (11.2، DEC-0150 د-1): /app/ بتفتح اللوحة، والكروت = محرك المؤشرات (GET /api/v1/kpis) بنفس الترتيب والأرقام،
// وعلامة الظل على المحاسبة، والمؤجلين، وفلتر الفترة والمشروع، والضغط على الكارت بيفتح شاشة المصدر بنفس الفلتر، والصلاحيات.
// التشغيل: node tests-web/dashboard-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shift = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const month1 = `${today.slice(0, 7)}-01`;
  const P = (id, o) => Object.assign({ id, extraFields: [], attachments: [] }, o);
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [
      { id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active', value: 100000, budget: 1000, progress: 40, end: shift(-5) },
      { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active', value: 300000, budget: 200000, progress: 10, end: shift(200) },
    ],
    workers: [P('w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 300 }), P('w2', { code: 'WRK-002', name: 'عامل تاني', status: 'active', dailyWage: 200 })],
    workerAttendance: [{ id: 'a1', personType: 'worker', personKind: 'worker', personId: 'w1', workerId: 'w1', date: today, status: 'present', days: 1, dayWage: 300, deduction: 0, notes: '', project: 'مشروع الشروق' }],
    expenses: [{ id: 'x1', date: today, project: 'مشروع الشروق', amount: 2500, type: 'نثريات', notes: '' }],
    ledger: { suppliers: [{ id: 'sp1', name: 'مورد الحديد', extraFields: [], attachments: [] }], payments: [],
      invoices: [{ id: 'i1', supplierId: 'sp1', invoiceNo: 'F-1', date: today, project: 'برج النيل', baseValue: 1000, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 1000, netInvoice: 1000, isReturn: false, attachments: [] }] },
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const cards = () => page.evaluate(() => [...document.querySelectorAll('.kpi-card')].map((c) => ({ id: c.getAttribute('data-kpi'), status: c.getAttribute('data-status'),
    main: (c.querySelector('.kpi-main') || { innerText: '' }).innerText.trim(), shadow: !!c.querySelector('.kpi-shadow'), href: c.getAttribute('href') })));
  const ar = (n, d = 0) => page.evaluate(([n, d]) => (Number(n) || 0).toLocaleString('ar-EG', { maximumFractionDigits: d }), [n, d]);
  const arMoney = (n) => page.evaluate((n) => `${(Number(n) || 0).toLocaleString('ar-EG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`, n);

  console.log('[11.2] اللوحة هي الصفحة الرئيسية');
  await page.goto(url + '/app/'); await page.waitForSelector('.kpi-card'); await settle(400);
  ok(/\/app\/dashboard$/.test(page.url()), '/app/ بتفتح /app/dashboard', page.url());
  ok(await page.isVisible('#nav [data-section="dashboard"], #nav a[href$="/dashboard"]'), '«مركز المتابعة» في الهيدر');
  eq([await page.inputValue('#dashFrom'), await page.inputValue('#dashTo')], [month1, today], 'الفترة الافتراضية: الشهر الحالي');

  console.log('[11.2] الكروت = محرك المؤشرات');
  let k = (await api('GET', '/api/v1/kpis')).body;
  // مفيش تبويب «مركز المتابعة»: كل مؤشر بقى في تبويبه
  const allTabs = await page.evaluate(() => [...document.querySelectorAll('#dashTabs [data-tab]')].map((b) => b.getAttribute('data-tab')));
  let c = [];
  const texts = {};
  for (const t of allTabs) { await page.click(`#dashTabs [data-tab="${t}"]`); await settle(1500); c.push(...await cards()); if (t === 'cli') texts.k21 = await page.innerText('.kpi-card[data-kpi="K-21"]'); }
  c.sort((a, b) => a.id.localeCompare(b.id));
  // K-05..K-08 معلومتهم في لوحة التكلفة والقوائم المالية، فمالهمش كروت (منع التكرار)
  const NO_CARD = ['K-05', 'K-06', 'K-07', 'K-08'];
  eq(c.map((x) => x.id), k.kpis.map((x) => x.kpiId).filter((id) => !NO_CARD.includes(id)).sort(), 'المؤشرات موزّعة على التبويبات من غير تكرار');
  eq(c.filter((x) => x.status === 'deferred').map((x) => x.id), ['K-21', 'K-22'], 'المؤجلين (العقود والمشتريات)');
  ok(/مستني موديول العقود/.test(texts.k21), 'سبب التأجيل ظاهر');
  eq(c.filter((x) => x.shadow).map((x) => x.id), ['K-18', 'K-19'], 'علامة «وضع ظل» على المحاسبة بس');
  const V = Object.fromEntries(k.kpis.map((x) => [x.kpiId, x.values]));
  const M = Object.fromEntries(c.map((x) => [x.id, x.main]));
  eq([M['K-01'], M['K-04'], M['K-11'], M['K-13']], [await ar(V['K-01'].active), await ar(V['K-04'].lateProjects), await arMoney(V['K-11'].invoicesNet), await ar(V['K-13'].attendanceDays, 2)],
    'أرقام الكروت = السيرفر');
  eq([V['K-01'].active, V['K-04'].lateProjects, V['K-11'].invoicesNet, V['K-13'].attendanceDays], [2, 1, '1000.00', 1], 'البيانات التجريبية بتطلع أرقام (مش أصفار)');

  console.log('[تبويبات] كل تبويب فيه كروت قسمه، ومفيش أكواد K ظاهرة');
  ok(!/K-\d\d/.test(await page.innerText('app-dashboard')), 'أكواد المؤشرات مش ظاهرة');
  const tabIds = () => page.evaluate(() => [...document.querySelectorAll('#dashTabs [data-tab]')].map((b) => b.getAttribute('data-tab')));
  ok((await tabIds()).includes('stock') && !(await tabIds()).includes('home') && (await tabIds()).includes('cost'), 'التبويبات ظاهرة', (await tabIds()).join(' '));
  await page.click('#dashTabs [data-tab="proj"]'); await settle(200);
  eq((await cards()).map((x) => x.id), ['K-01', 'K-02', 'K-03', 'K-04'], 'تبويب المشاريع');
  ok(/tab=proj/.test(page.url()), 'التبويب في الرابط', page.url());

  console.log('[11.2] فلتر المشروع');
  await page.selectOption('#dashProject', 'pA');
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/kpis\?/.test(x.url()) && /projectId=pA/.test(x.url())), page.click('#dashApply')]); await settle(400);
  ok(/مشروع الشروق/.test(await page.innerText('#dashFilter')), 'اسم المشروع في الفلتر');
  k = (await api('GET', `/api/v1/kpis?projectId=pA&from=${month1}&to=${today}`)).body;
  await page.click('#dashTabs [data-tab="proj"]'); await settle(200);
  c = await cards();
  eq(c.find((x) => x.id === 'K-01').main, await ar(k.kpis.find((x) => x.kpiId === 'K-01').values.active), 'K-01 بالمشروع = السيرفر');
  eq(k.kpis.find((x) => x.kpiId === 'K-01').values, { active: 1, total: 1 }, 'مشروع واحد');

  console.log('[11.2] الكارت بيفتح شاشة المصدر بنفس الفلتر');
  await page.click('#dashTabs [data-tab="safety"]'); await page.click('.kpi-card[data-kpi="K-17"]'); await page.waitForSelector('#fiRepFrom'); await settle(500);
  ok(/\/app\/field-items\?/.test(page.url()) && /view=report/.test(page.url()) && /projectId=pA/.test(page.url()), 'تقرير البنود بالمشروع', page.url());
  eq([await page.inputValue('#fiRepFrom'), await page.inputValue('#fiRepTo'), await page.inputValue('#fiRepProject')], [month1, today, 'pA'], 'تقرير البنود: نفس الفترة والمشروع');
  await page.goto(url + '/app/dashboard'); await page.waitForSelector('.kpi-card'); await settle(300);
  await page.fill('#dashFrom', shift(-60)); await Promise.all([page.waitForResponse((x) => /\/api\/v1\/kpis\?/.test(x.url()) && x.url().includes('from=' + shift(-60))), page.click('#dashApply')]); await settle(300);
  await page.fill('#dashFrom', shift(-60)); await Promise.all([page.waitForResponse((x) => /\/api\/v1\/kpis\?/.test(x.url()) && x.url().includes('from=' + shift(-60))), page.click('#dashApply')]); await settle(300);
  await page.click('#dashTabs [data-tab="sup"]'); await page.click('.kpi-card[data-kpi="K-11"]'); await page.waitForSelector('#invFilterFrom'); await settle(500);
  eq([await page.inputValue('#invFilterFrom'), await page.inputValue('#invFilterTo').catch(() => today)], [shift(-60), today], 'الفواتير: نفس الفترة');
  await page.goto(url + `/app/dashboard`); await page.waitForSelector('.kpi-card'); await settle(300);
  await page.click('#dashTabs [data-tab="hr"]'); await page.click('.kpi-card[data-kpi="K-13"]'); await page.waitForSelector('#wattFrom'); await settle(600);
  eq([await page.inputValue('#wattFrom'), await page.inputValue('#wattTo').catch(() => today)], [month1, today], 'اليوميات: نفس الفترة');

  console.log('[التكلفة] لوحة المشاريع');
  await page.goto(url + '/app/dashboard?tab=cost'); await page.waitForSelector('app-dash-cost .cs-card');
  eq([await page.$$eval('.cs-tile', (x) => x.length), await page.$$eval('#costCompare', (x) => x.length)], [4, 0], 'أربع مربعات من غير صندوق المقارنة');

  console.log('[11.2] الصلاحيات: الكروت حسب صلاحيتك');
  eq((await api('POST', '/api/users', { username: 'dash_wh', password: 'Data#User#2026', name: 'أمين المخزن', role: 'warehouse' })).status, 201, 'مستخدم «مخازن»');
  const { request } = require('playwright');
  const whCtx = await request.newContext({ baseURL: url, ignoreHTTPSErrors: true });
  const whTok = (await (await whCtx.post('/api/auth/login', { data: { username: 'dash_wh', password: 'Data#User#2026' } })).json()).accessToken;
  const whK = (await api('GET', '/api/v1/kpis', null, whTok)).body.kpis.map((x) => x.kpiId);
  ok(whK.includes('K-12') && !whK.includes('K-08') && !whK.includes('K-09') && whK.length < 22, 'أمين المخزن: المخزون أيوه، والمحاسبة والموردين لأ', whK.join(' '));
  await whCtx.dispose();
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'dash_wh');
  await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForSelector('.kpi-card', { timeout: 20000 }); await p2.waitForTimeout(500);
  const seen = [];
  for (const t of await p2.evaluate(() => [...document.querySelectorAll('#dashTabs [data-tab]')].map((b) => b.getAttribute('data-tab')))) {
    await p2.click(`#dashTabs [data-tab="${t}"]`); await p2.waitForTimeout(300);
    seen.push(...await p2.evaluate(() => [...document.querySelectorAll('.kpi-card')].map((c) => c.getAttribute('data-kpi'))));
  }
  // الكروت الظاهرة كلها من المسموح له، ومفيش تكرار
  ok(seen.length && seen.every((id) => whK.includes(id)) && new Set(seen).size === seen.length, 'شاشته = المؤشرات المسموحة له بس', seen.join(' '));
  const whTabs = await p2.evaluate(() => [...document.querySelectorAll('#dashTabs [data-tab]')].map((b) => b.getAttribute('data-tab')));
  ok(whTabs.includes('stock') && !whTabs.includes('sup') && !whTabs.includes('hr'), 'أمين المخزن: تبويباته بس', whTabs.join(' '));
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
