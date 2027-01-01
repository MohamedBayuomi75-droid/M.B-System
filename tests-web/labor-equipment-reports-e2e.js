// تقارير العمالة والمعدات (11.5، DEC-0150 د-10): /app/reports/labor و/app/reports/equipment — الجدول والإجمالي = API (= مؤشرات اللوحة K-13…K-15)،
// واللينكات من اللوحة بنفس الفترة والمشروع، والفلاتر، والتصدير Excel (الأرقام كأرقام)، والطباعة، والصلاحيات.
// التشغيل: node tests-web/labor-equipment-reports-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const fs = require('fs');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const shift = (d) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const FROM = shift(-30);
  const P = (id, o) => Object.assign({ id, extraFields: [], attachments: [] }, o);
  const A = (id, o) => Object.assign({ id, status: 'present', days: 1, deduction: 0, notes: '' }, o);
  const W = (id, pid, o) => A(id, Object.assign({ personType: 'worker', personKind: 'worker', personId: pid, workerId: pid }, o));
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }, { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active' }],
    supervisors: [P('s1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active', dailyWage: 400, departmentId: '__core_supervisors__', categoryId: '__core_supervisors__' })],
    workers: [
      P('w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', workerType: 'temporary', dailyWage: 300, supervisorId: 's1', departmentId: '__core_workers_temp__', categoryId: '__core_workers_temp__' }),
      P('w2', { code: 'WRK-002', name: 'عامل تاني', status: 'active', workerType: 'temporary', dailyWage: 250, departmentId: '__core_workers_temp__', categoryId: '__core_workers_temp__' }),
    ],
    drivers: [P('d1', { code: 'DRV-001', name: 'أحمد السواق', status: 'active', dailyWage: 280, departmentId: '__core_drivers__', categoryId: '__core_drivers__' })],
    workerAttendance: [
      W('a1', 'w1', { date: shift(-5), dayWage: 300, days: 1, project: 'مشروع الشروق' }),
      W('a2', 'w1', { date: shift(-4), dayWage: 300, days: 1, project: 'برج النيل' }),
      W('a3', 'w1', { date: shift(-3), status: 'absent', dayWage: 300, days: 0, project: 'مشروع الشروق' }),
      W('a4', 'w2', { date: shift(-2), dayWage: 250, days: 2, project: 'برج النيل' }),
      A('c1', { personType: 'driver', personKind: 'driver', personId: 'd1', driverId: 'd1', workerId: '', date: shift(-1), dayWage: 280, project: 'برج النيل' }),
    ],
    workerPayments: [{ id: 'p1', type: 'pay', scope: 'self', notes: '', personType: 'worker', personId: 'w1', workerId: 'w1', date: shift(-1), amount: 300, payCategory: 'دفع يوميات', payKind: 'daily' }],
    equipment: [P('q1', { code: 'EQ-001', name: 'لودر', status: 'working', dailyCost: 1000 }), P('q2', { code: 'EQ-002', name: 'هراس', status: 'maintenance', dailyCost: 500 })],
    equipmentDaily: [
      { id: 'ed1', equipmentId: 'q1', date: shift(-3), days: 1, hours: 8, fuelLiters: 40, kind: 'work', project: 'مشروع الشروق', notes: '' },
      { id: 'ed2', equipmentId: 'q1', date: shift(-2), days: 1, hours: 0, fuelLiters: 0, kind: 'idle', project: 'برج النيل', notes: '' },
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
  const rowsOf = (t) => page.evaluate((t) => [...document.querySelectorAll(`${t} tbody tr[data-id]`)].map((r) => (r.getAttribute('data-kind') ? r.getAttribute('data-kind') + ':' : '') + r.getAttribute('data-id')), t);
  const money = (n) => page.evaluate((n) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })), n);
  const ar = (n, d = 2) => page.evaluate(([n, d]) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: d }), [n, d]);
  const card = (c, k) => page.innerText(`${c} [data-k="${k}"] .num`).then((s) => s.trim());
  const XLSX = require(path.join(__dirname, '../frontend/public/vendor/xlsx.full.min.js'));
  const download = async (btn) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(btn)]);
    const f = path.join(require('os').tmpdir(), `rep-${Date.now()}.xlsx`); await dl.saveAs(f);
    const wb = XLSX.read(fs.readFileSync(f)); fs.unlinkSync(f);
    return { name: dl.suggestedFilename(), sheets: wb.SheetNames, aoa: XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }) };
  };
  const printed = async (btn) => { await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; }); await page.click(btn); return page.evaluate(() => window.__printed); };

  console.log('[11.5] اللينكات من اللوحة بنفس الفترة');
  await page.goto(url + '/app/dashboard?tab=hr'); await page.waitForSelector('.kpi-card'); await settle(300);
  ok(await page.isVisible('#dashLaborReport'), 'لينك «تقرير العمالة» في تبويب الموارد البشرية');
  await page.fill('#dashFrom', FROM); await Promise.all([page.waitForResponse((x) => /\/api\/v1\/kpis\?/.test(x.url()) && x.url().includes('from=' + FROM)), page.click('#dashApply')]); await settle(300);
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/labor/.test(x.url())), page.click('#dashLaborReport')]);
  await page.waitForSelector('#lrTable tbody tr[data-id]'); await settle(400);
  eq([await page.inputValue('#lrFrom'), await page.inputValue('#lrTo')], [FROM, today], 'تقرير العمالة: نفس فترة اللوحة');

  console.log('[11.5] تقرير العمالة = السيرفر = K-13/K-14');
  const L = (await api('GET', `/api/v1/reports/labor?from=${FROM}&to=${today}`)).body;
  const K = Object.fromEntries((await api('GET', `/api/v1/kpis?from=${FROM}&to=${today}`)).body.kpis.map((x) => [x.kpiId, x.values]));
  eq(await rowsOf('#lrTable'), L.rows.map((x) => `${x.kind}:${x.id}`), 'نفس الناس وبنفس الترتيب (عمال، مشرفين، سواقين)');
  eq([L.totals.attendanceDays, L.totals.records, L.totals.balance], [K['K-13'].attendanceDays, K['K-13'].records, K['K-14']], 'الإجمالي = K-13 وK-14');
  eq([L.totals.attendanceDays, L.totals.records], [5, 5], 'البيانات التجريبية بتطلع أرقام (مش أصفار)');
  const w1 = L.rows.find((x) => x.kind === 'worker' && x.id === 'w1');
  eq([w1.days, w1.records, w1.absent, w1.paid], [2, 3, 1, '300.00'], 'عامل أول: الحضور والغياب والمصروف');
  eq([await card('#lrCards', 'attendanceDays'), await card('#lrCards', 'balance')], [await ar(L.totals.attendanceDays), await money(L.totals.balance.total)], 'الكروت = السيرفر');
  await page.selectOption('#lrKind', 'driver'); await settle(200);
  eq(await rowsOf('#lrTable'), ['driver:d1'], 'فلتر النوع: السواقين');
  await page.selectOption('#lrKind', '');
  const lx = await download('#lrExport');
  eq([lx.name, lx.sheets], [`labor-report-${FROM}-${today}.xlsx`, ['العمالة']], 'ملف Excel: الاسم والشيت');
  const lh = lx.aoa[2], lt = lx.aoa[lx.aoa.length - 1], bi = lh.indexOf('الرصيد');
  eq([lx.aoa.length - 4, lt[0], lt[lh.indexOf('أيام الحضور')], typeof lt[bi], lt[bi]], [L.rows.length, 'الإجمالي', 5, 'number', Number(L.totals.balance.total)], 'الصفوف والإجمالي = السيرفر، والأرقام كأرقام');
  eq(await printed('#lrPrint'), 1, 'طباعة تقرير العمالة');

  console.log('[11.5] العمالة بفلتر المشروع (الحضور بس)');
  await page.goto(url + `/app/reports/labor?from=${FROM}&projectId=pA`); await page.waitForSelector('#lrTable tbody tr[data-id]'); await settle(400);
  const LA = (await api('GET', `/api/v1/reports/labor?from=${FROM}&to=${today}&projectId=pA`)).body;
  const KA = (await api('GET', `/api/v1/kpis?ids=K-13&from=${FROM}&to=${today}&projectId=pA`)).body.kpis[0].values;
  eq([await rowsOf('#lrTable'), LA.totals.attendanceDays, KA.attendanceDays], [['worker:w1'], 1, 1], 'عامل أول بس، والأيام = K-13 بالمشروع');
  ok(/الحضور بس/.test(await page.innerText('#lrFilter')) && !(await page.$('#lrCards [data-k="balance"]')), 'المستحقات مخفية مع فلتر المشروع، ومكتوب ليه');
  const lrPick = async (p) => { await page.selectOption('#lrProject', p); await page.click('#lrApply'); };
  await staleReply(page, { name: 'تقرير العمالة: رد مشروع قديم مايكتبش فوق الأحدث', match: '/api/v1/reports/labor', read: '#lrTable', older: () => lrPick(''), newer: () => lrPick('pA') });

  console.log('[11.5] تقرير المعدات = السيرفر = K-15');
  await page.goto(url + '/app/dashboard?tab=equip'); await page.waitForSelector('.kpi-card'); await settle(300);
  await page.fill('#dashFrom', FROM); await Promise.all([page.waitForResponse((x) => /\/api\/v1\/kpis\?/.test(x.url()) && x.url().includes('from=' + FROM)), page.click('#dashApply')]); await settle(300);
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/equipment/.test(x.url())), page.click('#dashEqReport')]);
  await page.waitForSelector('#erTable tbody tr[data-id]'); await settle(400);
  const Q = (await api('GET', `/api/v1/reports/equipment?from=${FROM}&to=${today}`)).body;
  const K15 = K['K-15'];
  eq([Q.totals.total, Q.totals.outOfService, Q.totals.operated, Q.totals.hours, Q.totals.cost], [K15.total, K15.outOfService, K15.operated, K15.hours, K15.cost], 'الإجمالي = K-15');
  eq(await rowsOf('#erTable'), Q.rows.map((x) => x.id), 'نفس المعدات');
  const q1 = Q.rows.find((x) => x.id === 'q1');
  eq([q1.records, q1.workRecords, q1.idleRecords, q1.hours, q1.fuel], [2, 1, 1, 8, 40], 'اللودر: شغل ووقوف وساعات ووقود');
  ok(Number(q1.cost) > 0 && q1.costPerHour === (Number(q1.cost) / 8).toFixed(2), 'التكلفة وتكلفة الساعة', JSON.stringify(q1));
  eq(await page.getAttribute('#erTable tr[data-id="q2"]', 'data-out'), 'true', 'الهراس: صيانة');
  eq(await card('#erCards', 'cost'), await money(Q.totals.cost), 'كارت التكلفة = السيرفر');
  ok(Q.can.dues && Number(q1.balance) === Math.round((Number(q1.due) - Number(q1.paid)) * 100) / 100, 'المستحق والمدفوع والباقي للمعدة', JSON.stringify([q1.due, q1.paid, q1.balance]));
  eq(await page.$$eval('#erTable tr[data-id="q1"] td', (xs) => xs.slice(-3).map((x) => x.textContent.trim())), [await money(q1.due), await money(q1.paid), await money(q1.balance)], 'أعمدة المستحق والمدفوع والباقي = السيرفر');
  await page.check('#erOperatedOnly'); await settle(200);
  eq(await rowsOf('#erTable'), ['q1'], '«اللي اشتغلت بس»');
  const ex = await download('#erExport');
  const eh = ex.aoa[2], erow = ex.aoa.slice(3).find((r) => r[0] === 'EQ-001'), et = ex.aoa[ex.aoa.length - 1];
  eq([ex.name, erow[eh.indexOf('ساعات')], et[eh.indexOf('التكلفة')]], [`equipment-report-${FROM}-${today}.xlsx`, 8, Number(Q.totals.cost)], 'ملف Excel المعدات: الساعات والإجمالي كأرقام');
  eq(await printed('#erPrint'), 1, 'طباعة تقرير المعدات');
  await page.goto(url + `/app/reports/equipment?from=${FROM}&projectId=pB`); await page.waitForSelector('#erTable tbody tr[data-id]'); await settle(400);
  const QB = (await api('GET', `/api/v1/reports/equipment?from=${FROM}&to=${today}&projectId=pB`)).body;
  eq([await rowsOf('#erTable'), QB.rows[0].records, QB.rows[0].idleRecords], [['q1'], 1, 1], 'فلتر المشروع: سجل الوقوف في برج النيل بس');
  const erPick = async (p) => { await page.selectOption('#erProject', p); await page.click('#erApply'); };
  await staleReply(page, { name: 'تقرير المعدات: رد مشروع قديم مايكتبش فوق الأحدث', match: '/api/v1/reports/equipment', read: '#erTable', older: () => erPick('pA'), newer: () => erPick('pB') });

  console.log('[11.5] الصلاحيات');
  eq((await api('POST', '/api/users', { username: 'rep5_wh', password: 'Data#User#2026', name: 'أمين المخزن', role: 'warehouse' })).status, 201, 'مستخدم «مخازن»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'rep5_wh'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForSelector('.kpi-card', { timeout: 20000 }); await p2.waitForTimeout(500);
  const whK = await p2.evaluate(() => [...document.querySelectorAll('.kpi-card')].map((c) => c.getAttribute('data-kpi')));
  eq([!!(await p2.$('#dashLaborReport')), !!(await p2.$('#dashEqReport'))], [whK.includes('K-13') || whK.includes('K-14'), whK.includes('K-15')], 'اللينكات حسب المؤشرات اللي ظاهرة له');
  const { request } = require('playwright');
  const rc = await request.newContext({ baseURL: url, ignoreHTTPSErrors: true });
  const whTok = (await (await rc.post('/api/auth/login', { data: { username: 'rep5_wh', password: 'Data#User#2026' } })).json()).accessToken;
  await rc.dispose();
  const st = async (u) => (await api('GET', u, null, whTok)).status;
  const canLabor = (await st('/api/v1/dailies/list')) === 200 || (await st('/api/v1/dues/table?tab=workers')) === 200;
  eq(await st('/api/v1/reports/labor'), canLabor ? 200 : 403, 'تقرير العمالة حسب صلاحية اليوميات والمستحقات');
  await p2.goto(url + '/app/reports/labor'); await p2.waitForSelector(canLabor ? '#lrTable' : '#lrError', { timeout: 15000 });
  ok(canLabor || /صلاحية/.test(await p2.innerText('#lrError')), 'الشاشة: الجدول أو «ماعندكش صلاحية»');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
