// الضوابط والنظام: مسارات الاعتماد الثمانية وتحذير فصل المهام، وحدود المصروفات، ومدد التنبيهات، وحالة النظام والنسخة اليدوية وفحص الترقيم،
// وبيانات الشركة وقواعد العمل وظهورها في الطباعة، والجلسات النشطة. التشغيل: node tests-web/controls-e2e.js (بناء السيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const fs = require('fs'), path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const SHOTS = process.env.SHOTS;
(async () => {
  const { browser, page, base: url, errors } = await openWebApp({ users: [baseUser], schemaVersion: 9, projects: [{ id: 'p1', name: 'المشروع الأول' }] });
  const settle = (ms = 300) => page.waitForTimeout(ms);
  const shot = async (n, p = page) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: true }); } };
  let tok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url())) tok = h.slice(7); });
  const api = (m, u, body, t) => page.evaluate(async ([m, u, body, t]) => { const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch { /* فاضي */ } return { status: r.status, body: j }; }, [m, u, body || null, t || tok]);
  const put = (re) => page.waitForResponse((x) => re.test(x.url()) && x.request().method() === 'PUT');
  const boss = (await api('POST', '/api/users', { username: 'ct_boss', password: 'Data#User#2026', name: 'المعتمد الأول', role: 'glAccountant' })).body;
  const fin = (await api('POST', '/api/users', { username: 'ct_fin', password: 'Data#User#2026', name: 'المدير المالي', role: 'financeManager' })).body;
  ok(boss.id && fin.id, 'مستخدمين للاختبار');

  console.log('[المسارات] الثمانية ظاهرين، وكل واحد بينفع يتعمل من الشاشة');
  await page.goto(url + '/app/controls'); await page.waitForSelector('#pathsTable tr[data-path]');
  const CODES = ['gl-journal', 'gl-posting-batch', 'gl-opening', 'client-certificate', 'client-change-order', 'subcontractor-certificate', 'stock-adjustment', 'person-change'];
  eq(await page.$$eval('#pathsTable tr[data-warnings]', (x) => x.map((r) => r.dataset.path)), CODES, 'الثمانية بالترتيب');
  const warns = (c) => page.getAttribute(`#pathsTable tr[data-path="${c}"][data-warnings]`, 'data-warnings');
  const pick = async (i, names) => {
    await page.click(`.path-level[data-level="${i + 1}"] mb-select .mbs-tr`);
    for (const n of names) await page.click(`.path-level[data-level="${i + 1}"] .mbs-opt:has-text("${n}")`);
    await page.keyboard.press('Escape'); await settle(100);
    if (await page.$('.path-level .mbs-pnl')) await page.click('#pathModal .modal-header h3');
  };
  const save = async () => { await Promise.all([put(/config\/paths\//), page.click('#pfSave')]); await page.waitForSelector('#pathModal', { state: 'detached' }); await settle(); };
  for (const c of CODES) {
    if ((await warns(c)).includes('NO_PATH')) await page.click(`tr[data-path="${c}"] .path-new`); else await page.click(`tr[data-path="${c}"] .path-edit`);
    await page.waitForSelector('#pathForm'); eq(!!(await page.$('#pfFrom')), !['stock-adjustment', 'person-change'].includes(c), c + ': نطاق القيمة للي بيتبعت بقيمة بس');
    while (await page.$('.lvl-del')) await page.click('.lvl-del');
    if ((await page.inputValue('#pfApp0')) === '') { await pick(0, ['المعتمد الأول', 'المدير المالي']); }
    if (c === 'person-change') await shot('path-window');
    await save(); ok(!(await warns(c)).includes('NO_PATH'), c + ': المسار شغّال');
  }

  console.log('[المسارات] نطاق ناقص، وإلغاء فصل المهام بتحذير وتأكيد ومرجع');
  await page.click('tr[data-path="client-certificate"] .path-edit'); await page.fill('#pfTo', '1,000'); await save();
  ok((await warns('client-certificate')).includes('RANGE_GAP') && /أكتر من 1,000\.00|أكتر من/.test(await page.innerText('tr[data-path="client-certificate"][data-warnings]')), 'القيم اللي من غير مسار ظاهرة');
  await page.click('tr[data-path="client-certificate"] .path-new'); eq(await page.inputValue('#pfFrom'), '1000.000001', 'النطاق الجديد بيبدأ من بعد القديم'); await pick(0, ['المدير المالي']); await save();
  ok(!(await warns('client-certificate')).includes('RANGE_GAP'), 'النطاق اتغطّى'); eq(await page.locator('tr[data-path="client-certificate"]').count(), 2, 'مسارين بنطاقين');
  await page.click('tr[data-path="gl-journal"] .path-edit'); await page.waitForSelector('#pathForm');
  const fixed = !!(await page.$('#pfSodFixed')); ok(fixed || await page.$('#pfSelf'), 'فصل المهام: إلزامي أو اختياري حسب النوع'); await page.click('#pathForm .modal-close');
  await page.click('tr[data-path="person-change"] .path-edit'); await page.check('#pfSelf'); await page.waitForSelector('#pfSodWarn');
  ok(/بيلغي فصل المهام/.test(await page.innerText('#pfSodWarn')), 'تحذير صريح'); await page.click('#pfSave'); ok(/مرجع/.test(await page.innerText('#pfError')), 'من غير مرجع: مرفوض');
  await page.fill('#pfRef', 'قرار إدارة تجريبي 1'); await page.click('#pfSave'); await page.waitForSelector('#askBox'); await shot('sod-ask'); await page.click('#askNo'); await settle(150);
  ok(await page.$('#pathForm'), 'رجوع: مااتحفظش والنافذة مفتوحة'); await page.click('#pfSave'); await page.waitForSelector('#askBox'); await Promise.all([put(/config\/paths\//), page.click('#askYes')]); await settle();
  ok((await warns('person-change')).includes('SOD_OFF'), 'فصل المهام ملغي ظاهر في الجدول');
  await page.click('tr[data-path="person-change"] .path-edit'); await page.uncheck('#pfSelf'); await save(); ok(!(await warns('person-change')).includes('SOD_OFF'), 'رجع فصل المهام'); await shot('approvals');

  console.log('[الحدود] حد اعتماد المصروفات وحد المرفق في نفس المكان');
  await page.fill('#limApprove', '5,000'); await Promise.all([put(/approval-limit$/), page.click('#limApproveSave')]); await settle();
  await page.fill('#limAttach', '750.5'); await Promise.all([page.waitForResponse((x) => /expenses\/settings$/.test(x.url())), page.click('#limAttachSave')]); await settle();
  const o = (await api('GET', '/api/v1/general-expenses/options')).body; eq([Number(o.approvalLimit), Number(o.attachThreshold)], [5000, 750.5], 'الحدّين اتحفظوا في مكانهم الأصلي');
  eq([await page.inputValue('#limApprove'), await page.inputValue('#limAttach')], ['5000', '750.5'], 'والشاشة بتقراهم');

  console.log('[التنبيهات] مصدر واحد: التغيير بيوصل للأرشيف والضمانات');
  await page.click('#controlsTabs [data-panel="alerts"]'); await page.waitForSelector('#alertsForm'); await shot('alerts');
  eq(await page.locator('#alertsForm input').count(), 9, 'كل المدد والحدود');
  await page.fill('#th_archiveSoonDays', '80'); await page.click('#thSave'); await settle(); ok(/التنبيه المبكر/.test(await page.innerText('#ctlError')), 'المبكر أقل من القريب: مرفوض');
  await page.fill('#th_archiveSoonDays', '20'); await page.fill('#th_archiveLaterDays', '45'); await page.fill('#th_guaranteeSoonDays', '15'); await Promise.all([put(/alerts\/thresholds$/), page.click('#thSave')]); await settle();
  const per = (await api('GET', '/api/v1/alerts/periods')).body; eq([per.archiveSoonDays, per.archiveLaterDays, per.guaranteeSoonDays], [20, 45, 15], 'اتحفظت');
  await page.goto(url + '/app/section/archive?view=expiry'); await page.waitForFunction(() => /خلال 20/.test(document.querySelector('.arc-stats')?.innerText || '')); ok(/خلال 20 يوم[\s\S]*خلال 45 يوم/.test(await page.innerText('.arc-stats')), 'الأرشيف بالمدد الجديدة');
  await page.goto(url + '/app/client-guarantees'); await page.waitForSelector('#gaSoon'); ok(/خلال 15 يوم/.test(await page.innerText('.stat-card:has(#gaSoon)')), 'الضمانات بالمدة الجديدة');

  console.log('[النظام] النسخ والثوابت والترقيم');
  await page.goto(url + '/app/controls?tab=system'); await page.waitForSelector('#numTable tbody tr'); await shot('system');
  ok(/ج\.م/.test(await page.innerText('#cCurrency')) && /مش متفعّل/.test(await page.innerText('#bkState')), 'الثوابت وحالة النسخ');
  ok(await page.locator('#numTable tbody tr').count() >= 20, 'كل أشكال الترقيم'); await page.click('#btnGaps'); await page.waitForSelector('#gapsResult'); eq(await page.getAttribute('#gapsResult', 'data-gaps'), '0', 'مفيش فجوات');
  await page.click('#btnBackup'); await page.fill('#bkPass', 'قصيرة'); await page.click('#bkGo'); ok(/12 حرف/.test(await page.innerText('#bkError')), 'كلمة مرور قصيرة: مرفوضة');
  await page.fill('#bkPass', 'ملف-النسخة-التجريبي'); await page.fill('#bkPass2', 'غير الأولى خالص'); await page.click('#bkGo'); await settle(200); ok(/مش زي بعض/.test(await page.innerText('#bkError')), 'الكلمتين مختلفتين: مرفوض');
  await page.fill('#bkPass2', 'ملف-النسخة-التجريبي'); const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bkGo')]);
  ok(/^M\.B-System-.*\.mbbak$/.test(dl.suggestedFilename()), 'الملف نزل: ' + dl.suggestedFilename()); eq(fs.readFileSync(await dl.path()).subarray(0, 9).toString(), 'MBBACKUP1', 'ملف مشفّر بصيغة البرنامج');
  await page.waitForSelector('#backupModal', { state: 'detached' }); await page.reload(); await page.waitForSelector('#bkManual'); ok(!/—/.test(await page.innerText('#bkManual b')), 'آخر نسخة يدوية اتسجّلت');

  console.log('[الشركة] الحقول الجديدة، والطباعة بيها، والفاضي مابيظهرش');
  await page.goto(url + '/app/settings'); await page.waitForSelector('#companyForm'); await settle();
  ok(/مش مرفوع/.test(await page.innerText('[data-paper="register"]')) && /archive\/folder\/company/.test(decodeURIComponent(await page.getAttribute('[data-paper="register"]', 'href'))), 'حالة ملف السجل برابط الأرشيف');
  for (const [k, v] of [['#setCompany', 'شركة الاختبار'], ['#setCompanyEn', 'Test Contracting'], ['#setRegister', '445566'], ['#setManager', 'مدير تجريبي'], ['#setFooter', 'سطر التذييل التجريبي']]) await page.fill(k, v);
  await Promise.all([page.waitForResponse((x) => /brand\/print$/.test(x.url())), page.click('#btnSaveSettings')]); await settle(); await shot('company');
  await page.emulateMedia({ media: 'print' });
  const head = await page.innerText('.print-brand'), foot = await page.innerText('.print-foot');
  ok(/شركة الاختبار/.test(head) && /Test Contracting/.test(head) && /سجل تجاري:\s*445566/.test(head), 'الترويسة المطبوعة'); ok(!/رقم ضريبي|هاتف|العنوان/.test(head), 'الفاضي مستخبي');
  ok(/مدير الشركة/.test(foot) && /مدير تجريبي/.test(foot) && /سطر التذييل التجريبي/.test(foot) && !/رئيس مجلس/.test(foot), 'التوقيع والتذييل'); await page.emulateMedia({ media: 'screen' });
  ok(!(await page.isVisible('.print-foot')), 'على الشاشة: التذييل مستخبي');

  console.log('[قواعد العمل] بتاريخ سريان وفورية');
  await page.click('#settingsTabs [data-panel="rules"]'); await page.waitForSelector('#instantRulesForm'); await settle();
  await page.fill('#setIdle', '40'); await Promise.all([put(/work-rules$/), page.click('#btnSaveWorkDays')]); await settle(); ok(/توقف المعدة/.test(await page.innerText('#workDaysHistory')) && /40%/.test(await page.innerText('#workDaysHistory')), 'نسبة التوقف في جدول التغييرات');
  await page.fill('#setLeaveDays', '30'); await page.fill('#setFuel', '15.75'); await Promise.all([put(/work-rules$/), page.click('#btnSaveInstant')]); await settle();
  const wr = (await api('GET', '/api/v1/settings/work-rules')).body; eq([wr.defaultLeaveDays, wr.defaultFuelPrice, wr.equipmentIdlePercent.current], [30, '15.75', 50], 'الفوري اتغيّر، والمؤرّخ لسه بالقديم لحد تاريخه'); await shot('rules');

  console.log('[العرض] من غير تزحلق أفقي على الكمبيوتر والتابلت والموبايل');
  for (const [n, w, h] of [['desktop', 1400, 900], ['tablet', 820, 1100], ['mobile', 390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const u of ['/app/controls', '/app/controls?tab=alerts', '/app/controls?tab=system', '/app/settings', '/app/users']) {
      await page.goto(url + u); await page.waitForSelector('.settings-card, #usersTabs'); await settle(400);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); ok(over <= 1, `${n} ${u}`, String(over));
      await shot(`${n}${u.replace(/\W+/g, '-')}`);
    }
  }
  await page.setViewportSize({ width: 1400, height: 900 });

  console.log('[الجلسات] جهاز تاني بيظهر، وبينتهي لوحده');
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: 'ar-EG' }), p2 = await ctx.newPage();
  await p2.goto(url + '/app/login'); await p2.fill('#username', 'ct_fin'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn'); await p2.waitForSelector('#dashFrom', { timeout: 20000 });
  await p2.goto(url + '/app/controls'); await p2.waitForSelector('#controlsTabs'); eq(await p2.$$eval('#controlsTabs [data-panel]', (x) => x.map((b) => b.dataset.panel)).then((x) => x.includes('approvals') || x.includes('system')), false, 'المدير المالي: التبويبات اللي ليه بس'); await p2.waitForSelector('#alertsForm');
  await page.goto(url + '/app/users'); await page.click('#usersTabs [data-panel="sessions"]'); await page.waitForSelector('#sessTable tr[data-user="ct_fin"]'); await shot('sessions');
  ok(await page.$('#sessTable tr[data-current="true"]'), 'جهازي متعلّم عليه'); await page.click('tr[data-user="ct_fin"] .sess-end'); await page.waitForSelector('#askBox'); await page.click('#askYes'); await page.waitForSelector('tr[data-user="ct_fin"]', { state: 'detached' });
  await p2.goto(url + '/app/dashboard'); await p2.waitForSelector('#loginBtn', { timeout: 15000 }); ok(true, 'الجهاز التاني خرج'); await ctx.close();
  await page.click('#btnLogoutAll'); await page.waitForSelector('#askBox'); await page.click('#askYes'); await page.waitForSelector('#loginBtn'); ok(true, 'الخروج من كل الأجهزة رجّع لصفحة الدخول');

  await browser.close(); summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
