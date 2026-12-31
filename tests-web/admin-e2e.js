// الإدارة (13م.1، DEC-0156): /app/users و/app/settings — الشاشة = API، والإضافة بمصفوفة الصلاحيات (تخصيص فوق قالب الدور)،
// وأفعال المستندات، والإيقاف والتفعيل، وتغيير كلمة المرور، وبيانات الشركة (نفس مستند الواجهة القديمة)، والأوراق المطلوبة، والصلاحيات.
// التشغيل: node tests-web/admin-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'p1', name: 'المشروع الأول' }, { id: 'p2', name: 'المشروع التاني' }], workers: [{ id: 'w1', code: 'WRK-001', name: 'عامل تجريبي', status: 'active', workerType: 'company', salary: 5000, departmentId: '__core_workers_perm__', extraFields: [], attachments: [] }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const usersResp = () => page.waitForResponse((x) => /\/api\/users$/.test(x.url()) && x.request().method() === 'GET');
  const gotoUsers = async () => { await Promise.all([usersResp(), page.goto(url + '/app/users')]); await page.waitForSelector('#usersCardsGrid'); await settle(300); };
  const userBy = async (name) => (await api('GET', '/api/users')).body.find((u) => u.username === name);
  const cards = () => page.evaluate(() => [...document.querySelectorAll('#usersCardsGrid .user-card')].map((c) => c.getAttribute('data-user')));

  console.log('[13م.1] المستخدمين: الشاشة = API');
  await gotoUsers();
  await page.goto(url + '/app/section/settings'); await page.waitForSelector('a[href$="/app/users"]', { timeout: 20000 });
  const navHrefs = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')));
  await gotoUsers();
  ok(navHrefs.some((h) => /\/app\/users$/.test(h)) && navHrefs.some((h) => /\/app\/settings$/.test(h)) && !navHrefs.some((h) => /#(users|backup)$/.test(h)), 'القايمة: المستخدمون والإعدادات بيفتحوا الشاشات الجديدة');
  let U = (await api('GET', '/api/users')).body;
  eq((await cards()).sort(), U.map((u) => u.username).sort(), 'الكروت = المستخدمين');
  eq((await page.innerText('#usTotal')).trim(), String(U.length), 'الإجمالي');
  ok(await page.$('#usersPage.page') && await page.$('.users-hero'), 'الكروت والإحصائيات');
  await page.click('#usersTabs [data-panel="roles"]'); ok(await page.waitForSelector('#rolesGuide .users-guide-item'), 'الأدوار والصلاحيات: تبويب لوحده'); await page.click('#usersTabs [data-panel="users"]');
  ok(!(await page.$(`.user-card[data-user="${U.find((u) => u.role === 'admin').username}"] .btn-toggle-user`)), 'مفيش «إيقاف» على حسابي');

  console.log('[13م.1] إضافة مستخدم بقالب الدور + تخصيص صفحة');
  await page.click('#btnAddUser'); await page.waitForSelector('#userForm');
  await page.fill('#uUser', 'ad_hr'); await page.fill('#uName', 'موظف الموارد'); await page.fill('#uPass', 'Data#User#2026');
  await page.selectOption('#uRole', 'hr'); await settle(200);
  const roles = (await api('GET', '/api/roles')).body;
  const hrT = roles.find((r) => r.key === 'hr').permissions;
  const pick = Object.keys(hrT.pages).find((k) => !hrT.pages[k].view);
  eq(await page.isChecked(`.perm-cb[data-page="leaves"][data-act="view"]`), !!hrT.pages.leaves?.view, 'المصفوفة اتملت من قالب الدور');
  await page.check(`.perm-cb[data-page="${pick}"][data-act="view"]`);
  await Promise.all([usersResp(), page.click('#btnSaveUser')]); await settle(400);
  let u = await userBy('ad_hr');
  ok(u && u.role === 'hr' && u.name === 'موظف الموارد' && u.mustChangePassword, 'اتضاف بالدور، وهيغيّر كلمة المرور أول دخول');
  eq(u.pages.map((p) => [p.page, p.view]), [[pick, true]], 'التخصيص = الصفحة اللي اتغيّرت بس');
  ok((await cards()).includes('ad_hr'), 'الكارت ظهر');

  console.log('[13م.1] تعديل: أفعال المستندات');
  await page.click('.user-card[data-user="ad_hr"] .btn-edit-user'); await page.waitForSelector('#docActions');
  ok(await page.isChecked(`.perm-cb[data-page="${pick}"][data-act="view"]`), 'التخصيص المحفوظ ظاهر');
  await page.selectOption('[data-doc-action="approve"]', 'grant'); await page.selectOption('[data-doc-action="pay"]', 'deny');
  await Promise.all([usersResp(), page.click('#btnSaveUser')]); await settle(400);
  const g = Object.fromEntries((await api('GET', `/api/users/${u.id}/doc-actions`)).body.grants.map((x) => [x.action, x.allowed]));
  eq(g, { approve: true, pay: false }, 'اعتماد مسموح، صرف ممنوع، والباقي افتراضي');
  await page.click('.user-card[data-user="ad_hr"] .btn-edit-user'); await page.waitForSelector('#docActions');
  eq([await page.inputValue('[data-doc-action="approve"]'), await page.inputValue('[data-doc-action="pay"]'), await page.inputValue('[data-doc-action="print"]')], ['grant', 'deny', ''], 'الأفعال المحفوظة ظاهرة');
  await page.click('#userForm .modal-close');
  const adminName = U.find((x) => x.role === 'admin').username;
  await page.click(`.user-card[data-user="${adminName}"] .btn-edit-user`); await page.waitForSelector('#userForm'); await settle(200);
  ok(!(await page.$('#docActions')), 'مدير النظام: مفيش أفعال مستندات (عنده كلها)');
  await Promise.all([usersResp(), page.click('#btnSaveUser')]); await settle(300);
  ok(!(await page.$('#userForm')), 'حفظ مدير النظام من غير أخطاء');

  console.log('[الإعدادات م1] مدير مشروع لازم له مشروع');
  await page.click('#btnAddUser'); await page.waitForSelector('#userForm');
  await page.fill('#uUser', 'ad_pm'); await page.fill('#uName', 'مدير مشروع تجريبي'); await page.fill('#uPass', 'Data#User#2026');
  await page.selectOption('#uRole', 'projectManager'); await settle(200);
  await page.click('#btnSaveUser'); await settle(200);
  ok(/مشروع واحد على الأقل/.test(await page.innerText('#userError')), 'من غير مشروع: مرفوض برسالة واضحة');
  await page.fill('#uProjSearch', 'التاني'); await settle(200);
  eq(await page.locator('#uProjects .proj-cb').count(), 1, 'البحث في المشاريع');
  await page.check('.proj-cb[data-project="p2"]'); await page.fill('#uProjSearch', ''); await page.check('.proj-cb[data-project="p1"]');
  await Promise.all([usersResp(), page.click('#btnSaveUser')]); await settle(300);
  eq([...((await userBy('ad_pm')).projectScope)].sort(), ['p1', 'p2'], 'مدير المشروع اتضاف بمشروعين');
  await page.click('.user-card[data-user="ad_pm"] .btn-edit-user'); await page.waitForSelector('#uProjects');
  ok(await page.isChecked('.proj-cb[data-project="p1"]') && await page.isChecked('.proj-cb[data-project="p2"]'), 'المشاريع المحفوظة ظاهرة');
  await page.click('#userForm .modal-close');

  console.log('[الإعدادات م1] سجل التدقيق: قبل ← بعد');
  await api('PATCH', `/api/users/${u.id}`, { name: 'موظف الموارد البشرية' });
  await page.goto(url + '/app/reports/audit'); await page.waitForSelector('#auTable tbody tr[data-action="users.update"]');
  const auRow = await page.innerText('#auTable tbody tr[data-action="users.update"] .au-values');
  ok(/الاسم:\s*موظف الموارد\s*←\s*موظف الموارد البشرية/.test(auRow), 'القيمة قبل ← القيمة بعد: ' + auRow);
  await gotoUsers();

  console.log('[13م.1] إيقاف وتفعيل وكلمة المرور');
  await page.click('.user-card[data-user="ad_hr"] .btn-toggle-user'); await page.waitForSelector('#askBox'); await page.click('#askNo'); await settle(200);
  eq((await userBy('ad_hr')).active, true, 'رجوع من التأكيد: مافيش حاجة اتغيّرت');
  await page.click('.user-card[data-user="ad_hr"] .btn-toggle-user'); await page.waitForSelector('#askBox');
  await Promise.all([usersResp(), page.click('#askYes')]); await settle(300);
  eq((await userBy('ad_hr')).active, false, 'اتوقف');
  ok(/موقوف/.test(await page.innerText('.user-card[data-user="ad_hr"]')), 'الكارت «موقوف»');
  await Promise.all([usersResp(), page.click('.user-card[data-user="ad_hr"] .btn-toggle-user')]); await settle(300);
  eq((await userBy('ad_hr')).active, true, 'اتفعّل');
  await page.click('.user-card[data-user="ad_hr"] .btn-reset-pass'); await page.waitForSelector('#resetForm');
  await page.fill('#rPass', 'Other#Pass#2026'); await Promise.all([usersResp(), page.click('#btnDoReset')]); await settle(300);
  ok(!(await page.$('#resetForm')), 'كلمة المرور اتغيّرت');

  console.log('[13م.1] الإعدادات: بيانات الشركة');
  await page.goto(url + '/app/settings'); await page.waitForSelector('#companyForm'); await settle(300);
  await page.fill('#setCompany', 'شركة الاختبار');
  await Promise.all([page.waitForResponse((x) => /settings\/company$/.test(x.url()) && x.request().method() === 'PUT'), page.click('#btnSaveSettings')]); await settle(300);
  const co = (await api('GET', '/api/v1/settings/company')).body;
  eq([co.companyName, co.workDaysPerMonth], ['شركة الاختبار', 26], 'اتحفظ');
  await page.click('#settingsTabs [data-panel="rules"]'); await page.waitForSelector('#workDaysForm'); await settle(200);
  eq(await page.inputValue('#setWorkDays'), '26', 'أيام العمل الافتراضية');
  await page.fill('#setWorkDays', '0'); await page.click('#btnSaveWorkDays'); await settle(200);
  ok(/1 لـ 31/.test(await page.innerText('#settingsError')), 'أيام عمل غلط: مرفوض');
  const wr0 = (await api('GET', '/api/v1/settings/work-rules')).body;
  ok(/تاريخ السريان/.test(await page.innerText('#workDaysWarn')), 'تحذير واضح إن التغيير من تاريخ السريان');
  await page.fill('#setWorkDays', '30');
  await Promise.all([page.waitForResponse((x) => /settings\/work-rules$/.test(x.url()) && x.request().method() === 'PUT'), page.click('#btnSaveWorkDays')]); await settle(300);
  const wr = (await api('GET', '/api/v1/settings/work-rules')).body.workDaysPerMonth;
  eq([wr.current, wr.history], [26, [{ from: wr0.suggestedFrom, value: 30 }]], 'الشهر الحالي 26، والجديد من أول الشهر اللي بعده');
  ok((await page.innerText('#workDaysHistory')).includes(wr0.suggestedFrom.split('-').reverse().join('/')), 'التاريخ dd/mm/yyyy في جدول التغييرات');

  console.log('[13م.1] الأوراق المطلوبة');
  await page.goto(url + '/app/settings'); await page.waitForSelector('#settingsTabs'); await settle(300);
  await page.click('[data-panel="forms"]'); await page.click('.req-kind-tab[data-kind="worker"]'); await settle(200);
  const labels = () => page.evaluate(() => [...document.querySelectorAll('#reqDocsListBox .req-doc-label')].map((x) => x.textContent.trim()));
  eq((await labels()).length, 9, 'الافتراضي للعمال');
  eq(await page.getAttribute('#reqDocsListBox', 'data-source'), 'default', 'المصدر: افتراضي');
  await page.fill('#reqDocNewName', 'ورقة تجريبية'); await page.click('#btnReqDocAdd'); await settle(400);
  ok((await labels()).includes('ورقة تجريبية'), 'اتضافت');
  let R = (await api('GET', '/api/v1/settings/required-docs')).body.kinds.worker;
  eq([R.source, R.docs.length], ['custom', 10], 'اتحفظت كقايمة مخصّصة');
  const w = (await api('GET', '/api/v1/workers')).body.rows.find((x) => x.id === 'w1');
  ok(w.issues.includes('ناقص: ورقة تجريبية'), 'ملاحظات العامل بقت فيها الورقة الجديدة');
  await page.click('#reqDocsListBox .req-doc-row:last-child .btn-req-del'); await page.waitForSelector('#askBox');
  ok(/ورقة تجريبية/.test(await page.innerText('#askBox')), 'حذف ورقة: تأكيد باسمها'); await page.click('#askNo'); await settle(200);
  ok((await labels()).includes('ورقة تجريبية'), 'رجوع: الورقة مكانها');
  await page.click('#reqDocsListBox .req-doc-row:last-child .btn-req-del'); await page.click('#askYes'); await page.waitForFunction(() => { const b = document.querySelector('#reqDocsListBox'); return b && !b.textContent.includes('ورقة تجريبية'); }, null, { timeout: 15000 }); await settle(200);
  ok(!(await labels()).includes('ورقة تجريبية'), 'اتحذفت');
  const stale = (await api('GET', '/api/v1/settings/required-docs')).body.rev;
  await api('PUT', '/api/v1/settings/required-docs/worker', { rev: stale, docs: [{ label: 'ورقة من جهاز تاني' }] });
  await page.fill('#reqDocNewName', 'ورقة متأخرة'); await page.click('#btnReqDocAdd'); await page.waitForSelector('#settingsError', { timeout: 15000 });
  ok(/حدّث الصفحة/.test(await page.innerText('#settingsError')), 'حد تاني عدّل نفس القايمة: الحفظ وقف برسالة تحديث');
  await page.goto(url + '/app/settings'); await page.waitForSelector('#settingsTabs'); await settle(300);
  await page.click('[data-panel="forms"]'); await page.click('.req-kind-tab[data-kind="worker"]'); await settle(200);
  eq(await labels(), ['ورقة من جهاز تاني'], 'بعد التحديث: تعديل الجهاز التاني سليم');
  await page.click('#btnReqDocReset'); await page.click('#askYes'); await settle(400);
  R = (await api('GET', '/api/v1/settings/required-docs')).body.kinds.worker;
  eq([(await labels()).length, R.docs.length], [9, 9], 'استعادة الافتراضي');

  console.log('[13م.1] الصلاحيات: غير المدير ماينفعش يدخل');
  eq((await api('POST', '/api/users', { username: 'ad_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'ad_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForSelector('#dashFrom', { timeout: 20000 }); await p2.waitForTimeout(400);
  await p2.goto(url + '/app/dashboard'); await p2.waitForTimeout(600);
  ok(!(await p2.evaluate(() => [...document.querySelectorAll('a[href]')].some((a) => /\/app\/(users|settings)$/.test(a.getAttribute('href'))))), 'غير المدير: مفيش روابط للمستخدمين والإعدادات في القايمة');
  for (const s of ['users', 'settings']) { await p2.goto(url + '/app/' + s); await p2.waitForTimeout(800); ok(p2.url().includes('/forbidden'), `/app/${s}: ممنوع`); }
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
