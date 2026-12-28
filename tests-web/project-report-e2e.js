// تقرير المشاريع (11.3، DEC-0150 د-10): /app/reports/projects — الصفوف والإجمالي = GET /api/v1/reports/projects (= مؤشرات اللوحة)،
// والرابط من اللوحة بنفس الفلتر، وفلتر المشروع من الرابط، و«الجارية بس»، والتصدير Excel (نفس الأرقام كأرقام)، والطباعة، والصلاحيات.
// التشغيل: node tests-web/project-report-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const fs = require('fs');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shift = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const month1 = `${today.slice(0, 7)}-01`;
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [
      { id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active', value: 100000, budget: 1000, progress: 40, end: shift(-5) },
      { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active', value: 300000, budget: 200000, progress: 10, end: shift(200) },
      { id: 'pC', code: 'PRJ-003', name: 'فيلا التجمع', status: 'completed', value: 50000, budget: 40000, progress: 100, end: shift(-90) },
    ],
    expenses: [
      { id: 'x1', date: today, project: 'مشروع الشروق', amount: 2500, type: 'نثريات', notes: '' },
      { id: 'x2', date: today, project: 'برج النيل', amount: 700, type: 'نثريات', notes: '' },
      { id: 'x3', date: today, project: 'مشروع قديم', amount: 300, type: 'نثريات', notes: '' },
    ],
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#prTable tbody tr[data-id]')].map((r) => ({ id: r.getAttribute('data-id'), late: r.getAttribute('data-late'), budget: r.getAttribute('data-budget') })));
  const money = (n) => page.evaluate((n) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })), n);
  const card = (k) => page.innerText(`#prCards [data-k="${k}"] .num`).then((s) => s.trim());

  console.log('[11.3] الرابط من اللوحة بنفس الفلتر');
  await page.goto(url + '/app/dashboard?tab=proj'); await page.waitForSelector('#dashProjReport'); await settle(300);
  await page.fill('#dashFrom', shift(-30)); await Promise.all([page.waitForResponse((x) => /\/api\/v1\/kpis\?/.test(x.url()) && x.url().includes('from=' + shift(-30))), page.click('#dashApply')]); await settle(300);
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/projects/.test(x.url())), page.click('#dashProjReport')]);
  await page.waitForSelector('#prTable'); await settle(400);
  ok(/\/app\/reports\/projects\?/.test(page.url()) && page.url().includes(`from=${shift(-30)}`), 'التقرير اتفتح بفترة اللوحة', page.url());
  eq([await page.inputValue('#prFrom'), await page.inputValue('#prTo')], [shift(-30), today], 'نفس الفترة في الفلتر');

  console.log('[11.3] الصفوف والإجمالي = السيرفر = مؤشرات اللوحة');
  const R = (await api('GET', `/api/v1/reports/projects?from=${shift(-30)}&to=${today}`)).body;
  const K = Object.fromEntries((await api('GET', `/api/v1/kpis?from=${shift(-30)}&to=${today}`)).body.kpis.map((x) => [x.kpiId, x.values]));
  eq((await rows()).map((x) => x.id), R.rows.map((x) => x.id), 'نفس المشاريع وبنفس الترتيب');
  eq([R.totals.active, R.totals.late, R.totals.over], [K['K-01'].active, K['K-04'].lateProjects, K['K-06'].over100], 'الإجمالي = مؤشرات اللوحة (الجاري، والمتأخر، والمتجاوز)');
  const pA = (await rows()).find((x) => x.id === 'pA');
  eq([pA.late, pA.budget], ['true', 'over'], 'مشروع الشروق: متأخر ومتجاوز الميزانية');
  eq(R.rows.find((x) => x.id === 'pA').costPeriod, '2500.00', 'تكلفة الفترة لمشروع الشروق (مش صفر)');
  eq([await card('costPeriod'), await card('estProfit')], [await money(R.totals.costPeriod), await money(R.totals.estProfit)], 'كروت التكلفة والربحية = السيرفر');
  eq(await page.innerText('#prTable tfoot th:nth-child(3)'), await money(R.totals.costPeriod), 'سطر الإجمالي: تكلفة الفترة');
  ok(/مشروع قديم/.test(await page.innerText('#prUnreg')), 'تكاليف على مشروع مش مسجّل ظاهرة تحت الجدول');

  console.log('[11.3] «الجارية بس»');
  await page.check('#prActiveOnly'); await settle(200);
  eq((await rows()).map((x) => x.id).sort(), R.rows.filter((x) => x.active).map((x) => x.id).sort(), 'الجارية بس');
  ok(!(await rows()).some((x) => x.id === 'pC'), 'المشروع المنتهي اختفى');

  console.log('[11.3] التصدير Excel');
  const XLSX = require(path.join(__dirname, '../frontend/public/vendor/xlsx.full.min.js'));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#prExport')]);
  eq(dl.suggestedFilename(), `projects-report-${shift(-30)}-${today}.xlsx`, 'اسم الملف بالفترة');
  const f = path.join(require('os').tmpdir(), `projects-report-${Date.now()}.xlsx`); await dl.saveAs(f);
  const wb = XLSX.read(fs.readFileSync(f)); fs.unlinkSync(f);
  eq(wb.SheetNames, ['المشاريع'], 'شيت المشاريع');
  const aoa = XLSX.utils.sheet_to_json(wb.Sheets['المشاريع'], { header: 1, defval: '' });
  const head = aoa[2]; const body = aoa.slice(3, -1); const tot = aoa[aoa.length - 1];
  eq(body.map((r) => r[0]), R.rows.filter((x) => x.active).map((x) => x.code), 'صفوف الملف = الجدول المعروض');
  const ci = head.indexOf('تكلفة الفترة');
  eq([typeof body[0][ci], tot[0], tot[ci]], ['number', 'الإجمالي', Number(R.totals.costPeriod)], 'الأرقام كأرقام، والإجمالي = السيرفر');

  console.log('[11.3] الطباعة');
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.click('#prPrint');
  eq(await page.evaluate(() => window.__printed), 1, 'زرار الطباعة');

  console.log('[11.3] فلتر المشروع من الرابط');
  await page.goto(url + '/app/reports/projects?projectId=pA'); await page.waitForSelector('#prTable tbody tr[data-id]'); await settle(400);
  eq([(await rows()).map((x) => x.id), await page.inputValue('#prProject'), await page.inputValue('#prFrom')], [['pA'], 'pA', month1], 'مشروع واحد، والفترة الافتراضية الشهر الحالي');
  ok(!(await page.$('#prUnreg')), 'مفيش سطر «مش مسجّل» مع فلتر مشروع');
  const KA = Object.fromEntries((await api('GET', '/api/v1/kpis?projectId=pA')).body.kpis.map((x) => [x.kpiId, x.values]));
  eq(await card('costPeriod'), await money(KA['K-05'].total), 'تكلفة الفترة بالمشروع = K-05 بالمشروع');
  const prPick = async (p) => { await page.selectOption('#prProject', p); await page.click('#prApply'); };
  await staleReply(page, { name: 'تقرير المشاريع: رد مشروع قديم مايكتبش فوق الأحدث', match: '/api/v1/reports/projects', read: '#prTable', older: () => prPick(''), newer: () => prPick('pA') });

  console.log('[11.3] الصلاحيات');
  eq((await api('POST', '/api/users', { username: 'rep_wh', password: 'Data#User#2026', name: 'أمين المخزن', role: 'warehouse' })).status, 201, 'مستخدم «مخازن»');
  const { request } = require('playwright');
  const whCtx = await request.newContext({ baseURL: url, ignoreHTTPSErrors: true });
  const whTok = (await (await whCtx.post('/api/auth/login', { data: { username: 'rep_wh', password: 'Data#User#2026' } })).json()).accessToken;
  await whCtx.dispose();
  const W = await api('GET', '/api/v1/reports/projects', null, whTok);
  // قرار المستخدم 2026-12-13: تكلفة المشاريع محتاجة صلاحية صفحة التكاليف، وأمين المخزن مالوش
  eq([W.status, W.body.can, W.body.rows.map((x) => x.id), W.body.rows[0].accounting, W.body.totals.accounting], [200, { costs: false, accounting: false }, R.rows.map((x) => x.id), null, null],
    'أمين المخزن: الموقف أيوه، والتكلفة والمحاسبة لأ');
  eq((await api('GET', '/api/v1/kpis?ids=K-08', null, whTok)).body.kpis.length, 0, 'ونفس الكلام في اللوحة: K-08 مش راجع له');

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
