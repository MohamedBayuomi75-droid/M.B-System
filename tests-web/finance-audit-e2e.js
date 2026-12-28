// المالية والمراجعة (11.6، DEC-0150): لوحة المالية في الإدارة (القوائم بعلامة الظل = /reports/finance = K-08/K-18/K-19)، والاعتمادات المعلّقة
// (= /reports/approvals = K-20)، وتقرير سجل التدقيق /app/reports/audit (الجدول = API، والفلاتر، والصفحات، والتصدير، والطباعة، والصلاحيات).
// التشغيل: node tests-web/finance-audit-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const fs = require('fs');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active', extraFields: [], attachments: [] }, { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active', extraFields: [], attachments: [] }],
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok, idem) => page.evaluate(async ([m, u, body, tok, idem]) => {
    const h = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }; if (idem) h['idempotency-key'] = idem;
    const res = await fetch(u, { method: m, headers: h, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok, idem || null]);
  const { request } = require('playwright');
  const login = async (username) => { const rc = await request.newContext({ baseURL: url, ignoreHTTPSErrors: true }); const t = (await (await rc.post('/api/auth/login', { data: { username, password: 'Data#User#2026' } })).json()).accessToken; await rc.dispose(); return t; };
  const newUser = async (username, role, name) => { eq((await api('POST', '/api/users', { username, password: 'Data#User#2026', name: name || username, role })).status, 201, `مستخدم «${role}»`); return login(username); };
  const money = (n) => page.evaluate((n) => (n === null || n === undefined ? '—' : (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ج.م'), n);
  const txt = (s) => page.innerText(s).then((x) => x.trim());
  const XLSX = require(path.join(__dirname, '../frontend/public/vendor/xlsx.full.min.js'));
  const download = async (btn) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(btn)]);
    const f = path.join(require('os').tmpdir(), `rep-${Date.now()}.xlsx`); await dl.saveAs(f);
    const wb = XLSX.read(fs.readFileSync(f)); fs.unlinkSync(f);
    return { name: dl.suggestedFilename(), sheets: wb.SheetNames, aoa: XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }) };
  };
  const printed = async (btn) => { await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; }); await page.click(btn); return page.evaluate(() => window.__printed); };

  console.log('[11.6] تجهيز: طلبين اعتماد من مستخدم تاني والمدير هو المعتمد');
  const me = (await api('GET', '/api/me')).body;
  const adminId = me.id || (me.user && me.user.id);
  ok(!!adminId, 'رقم المدير', JSON.stringify(me).slice(0, 200));
  const subTok = await newUser('fa_sub', 'ledgerAccountant', 'محاسب الموردين');
  eq((await api('POST', '/api/v1/approvals/config/document-types', { code: 'fa-doc', name: 'مستند تجريبي', module: 'ledger.invoices' })).status, 201, 'نوع مستند تجريبي');
  eq((await api('POST', '/api/v1/approvals/config/workflows', { documentType: 'fa-doc', allowSelfApproval: false, allowSameApproverAcrossLevels: false, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: adminId }] }] })).status, 201, 'مسار الاعتماد');
  for (const [doc, amount] of [['fa-1', '100'], ['fa-2', '250']]) {
    eq((await api('POST', '/api/v1/approvals/requests', { documentType: 'fa-doc', documentId: doc, amount }, subTok, `fa-${doc}-${Date.now()}`)).status, 201, `طلب ${doc}`);
    await settle(50);
  }

  console.log('[11.6] لوحة المالية = /reports/finance = المؤشرات، بعلامة الظل');
  await page.goto(url + '/app/dashboard'); await page.waitForSelector('.kpi-card'); await page.click('#dashTabs [data-tab="fin"]'); await page.waitForSelector('#dashFinance'); await settle(300);
  const F = (await api('GET', '/api/v1/reports/finance')).body;
  const K = Object.fromEntries((await api('GET', '/api/v1/kpis')).body.kpis.map((x) => [x.kpiId, x]));
  eq({ revenue: F.income.revenue, expenses: F.income.expenses, profit: F.income.netProfit }, K['K-08'].values, 'قائمة الدخل = K-08');
  eq([F.shadow, await page.isVisible('#dashFinance .fin-shadow')], [K['K-08'].shadow, false], 'مفيش علامة ظل في الشاشة');
  eq([await txt('#dashFinance [data-fin="revenue"] .num'), await txt('#dashFinance [data-fin="netProfit"] .num')], [await money(F.income.revenue), await money(F.income.netProfit)], 'الكروت = السيرفر');
  if (F.balanceSheet) eq(await txt('#dashFinance [data-fin="assets"] .num'), await money(F.balanceSheet.assets), 'الأصول = الميزانية');
  if (F.checks) eq([F.checks.trialBalanced, F.checks.reconciled], [K['K-19'].values.balanced, K['K-19'].values.reconciled], 'المراجعة = K-19');
  const href = await page.getAttribute('#dashFinLink', 'href');
  ok(href.includes('/accounting/statements') && href.includes(`from=${F.filter.from}`) && href.includes(`to=${F.filter.to}`), 'لينك القوائم بنفس الفترة', href);

  console.log('[11.6] الاعتمادات المعلّقة = /reports/approvals = K-20');
  await page.goto(url + '/app/section/tasks'); await page.waitForSelector('#dashApprTable'); await settle(200);
  const A = (await api('GET', '/api/v1/reports/approvals')).body;
  eq({ ...A.totals, staleDays: A.staleDays }, K['K-20'].values, 'الإجمالي = K-20');
  eq(A.rows.map((x) => x.documentId), ['fa-1', 'fa-2'], 'الأقدم الأول');
  const shown = await page.evaluate(() => [...document.querySelectorAll('#dashApprTable tbody tr[data-id]')].map((r) => r.getAttribute('data-id')));
  eq(shown, A.rows.slice(0, 5).map((x) => x.id), 'الجدول في اللوحة = السيرفر');
  ok((await txt('#dashApprovals h3')).includes(await page.evaluate((n) => n.toLocaleString('en-US'), A.totals.pending)), 'العدد في العنوان');
  eq(await page.getAttribute('#dashApprTable tbody tr[data-id]', 'data-stale'), 'false', 'طلب النهارده مش متأخر');
  eq((await api('GET', '/api/v1/reports/approvals', null, subTok)).body.totals.pending, 0, 'اللي بعت الطلب مش هو المعتمد → صفر عنده');

  console.log('[11.6] تقرير سجل التدقيق من اللوحة');
  await page.goto(url + '/app/dashboard?tab=fin'); await page.waitForSelector('#dashAuditReport'); await settle(200);
  ok(await page.isVisible('#dashAuditReport'), 'لينك «سجل التدقيق» للمدير');
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/audit/.test(x.url())), page.click('#dashAuditReport')]);
  await page.waitForSelector('#auTable tbody tr[data-id]'); await settle(400);
  const rowsOf = () => page.evaluate(() => [...document.querySelectorAll('#auTable tbody tr[data-id]')].map((r) => r.getAttribute('data-id')));
  const AU = (await api('GET', `/api/v1/reports/audit?from=${await page.inputValue('#auFrom')}&to=${await page.inputValue('#auTo')}&limit=200`)).body;
  eq(await rowsOf(), AU.rows.map((x) => x.key), 'الصفوف = السيرفر وبنفس الترتيب (الأحدث الأول)');
  ok(AU.totals.bySource.data > 0 && AU.totals.bySource.security > 0, 'فيه تعديلات بيانات وأحداث أمان', JSON.stringify(AU.totals.bySource));
  eq([await txt('#auCards [data-k="entries"] .num'), await txt('#auCards [data-k="security"] .num')], await page.evaluate((t) => [t.entries.toLocaleString('en-US'), t.bySource.security.toLocaleString('en-US')], AU.totals), 'الكروت = السيرفر');
  const pRow = AU.rows.find((x) => x.source === 'data' && x.entity === 'projects' && x.entityId === 'pA' && x.action === 'insert');
  ok(!!pRow, 'إضافة مشروع الشروق موجودة');
  eq(await page.evaluate((k) => [...document.querySelector(`#auTable tr[data-id="${k}"]`).cells].slice(2, 5).map((c) => c.innerText.trim()), pRow.key), ['تعديل بيانات', 'إضافة', 'المشاريع'], 'بالعربي: المصدر والعملية والسجل');

  console.log('[11.6] الفلاتر');
  await page.selectOption('#auSource', 'security'); await page.fill('#auQ', 'fa_sub');
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/audit/.test(x.url())), page.click('#auApply')]); await settle(300);
  const sec = await page.evaluate(() => [...document.querySelectorAll('#auTable tbody tr[data-id]')].map((r) => [r.getAttribute('data-source'), r.getAttribute('data-action')]));
  ok(sec.length > 0 && sec.every((x) => x[0] === 'security') && sec.some((x) => x[1] === 'users.create'), 'أمان بس، وفيه «إضافة مستخدم» fa_sub', JSON.stringify(sec));
  await page.selectOption('#auSource', ''); await page.fill('#auQ', ''); await page.selectOption('#auUser', String(adminId));
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/audit/.test(x.url())), page.click('#auApply')]); await settle(300);
  const AM = (await api('GET', `/api/v1/reports/audit?userId=${adminId}&limit=200`)).body;
  eq([await rowsOf(), AM.rows.every((x) => x.userId === adminId)], [AM.rows.map((x) => x.key), true], 'فلتر المستخدم = السيرفر');
  await page.selectOption('#auUser', '');
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/reports\/audit/.test(x.url())), page.click('#auApply')]); await settle(300);

  const auPick = async (s) => { await page.selectOption('#auSource', s); await page.click('#auApply'); };
  await staleReply(page, { name: 'سجل التدقيق: رد فلتر قديم مايكتبش فوق الأحدث', match: '/api/v1/reports/audit', read: '#auTable', older: () => auPick('security'), newer: () => auPick('') });

  console.log('[11.6] التصدير والطباعة');
  const ex = await download('#auExport');
  eq([ex.name, ex.sheets, ex.aoa.length - 3], [`audit-log-${AU.filter.from}-${AU.filter.to}.xlsx`, ['سجل التدقيق'], (await rowsOf()).length], 'ملف Excel: الاسم والشيت والصفوف');
  eq(await printed('#auPrint'), 1, 'طباعة السجل');
  ok(await page.isDisabled('#auPrev'), '«الأحدث» مقفول في أول صفحة');

  console.log('[11.6] الصلاحيات');
  const glTok = await newUser('fa_gl', 'glAccountant');
  eq((await api('GET', '/api/v1/reports/audit', null, glTok)).status, 403, 'المحاسب العام: السجل ممنوع');
  eq((await api('GET', '/api/v1/reports/finance', null, glTok)).status, (await api('GET', '/api/v1/gl/reports/statements', null, glTok)).status, 'المالية حسب صلاحية القوائم');
  const whTok = await newUser('fa_wh', 'warehouse');
  eq((await api('GET', '/api/v1/reports/finance', null, whTok)).status, (await api('GET', '/api/v1/gl/reports/statements', null, whTok)).status, 'المخازن: المالية حسب صلاحية القوائم');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'fa_wh'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForSelector('#dashFrom', { timeout: 20000 }); await p2.waitForTimeout(800);
  const whFinTab = !!(await p2.$('#dashTabs [data-tab="fin"]')); if (whFinTab) await p2.click('#dashTabs [data-tab="fin"]');
  const whFin = (await api('GET', '/api/v1/reports/finance', null, whTok)).status === 200;
  eq([!!(await p2.$('#dashFinance')), !!(await p2.$('#dashAuditReport')), !!(await p2.$('#dashApprovals'))], [whFin, false, false], 'المخازن: المالية حسب الصلاحية، ومفيش لينك سجل ولا اعتمادات');
  await p2.goto(url + '/app/reports/audit'); await p2.waitForSelector('#auError', { timeout: 15000 });
  ok(/للمدير/.test(await p2.innerText('#auError')), 'شاشة السجل: «للمدير بس»');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
