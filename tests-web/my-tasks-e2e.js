// «مهامي» ومركز المتابعة (13م.2، DEC-0156 م-6): المهام اليومية في نفس dailyTasks بتاعة الواجهة القديمة، و«بتاعتي» والكل،
// والتعليم والحذف، والمشاريع المعيّنة، وكارت المهام و«آخر العمليات» في اللوحة، والصلاحيات.
// التشغيل: node tests-web/my-tasks-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp, ADMIN_PW } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const { answerAll } = require(path.join(__dirname, 'lib/ask'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  await answerAll(page);
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const got = (re) => page.waitForResponse((x) => re.test(x.url()) && x.request().method() === 'GET');
  const tasksResp = () => Promise.all([got(/\/api\/v1\/my-tasks(\?|$)/), got(/\/api\/v1\/alerts(\?|$)/)]); // الشاشة بترسم لما الطلبين يرجعوا
  const cardTexts = (who) => page.evaluate((who) => [...document.querySelectorAll(`.task-card[data-who="${who}"] .task-daily .fc-task-title`)].map((x) => x.firstChild.textContent.trim()), who);
  const cards = () => page.evaluate(() => [...document.querySelectorAll('.task-card')].map((c) => c.getAttribute('data-who')));

  console.log('[13م.2] «مهامي»: بتفتح على بتاعتي، والمشروع المعيّن ليّ');
  await page.goto(url + '/app/my-tasks'); await page.waitForSelector('#taskStats'); await settle(300);
  const ME = (await api('GET', '/api/v1/my-tasks')).body.me.name; // اسم المدير على السيرفر
  const prj = (id, code, name, assignedTo) => ({ collection: 'projects', id, op: 'upsert', baseRev: 0, set: { id, code, name, status: 'active', assignedTo } });
  eq((await api('POST', '/api/sync', { changes: [prj('pA', 'PRJ-001', 'مشروع الشروق', ME), prj('pB', 'PRJ-002', 'برج النيل', 'مهندس الموقع')] })).status, 200, 'مشروعين عليهم مسؤول');
  await Promise.all([tasksResp(), page.reload()]); await page.waitForSelector('#taskStats'); await settle(300);
  let v = (await api('GET', '/api/v1/my-tasks')).body;
  const navHrefs = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')));
  ok(navHrefs.some((h) => /\/app\/dashboard$/.test(h)) && navHrefs.some((h) => /\/app\/section\/tasks$/.test(h)) && !navHrefs.some((h) => /#(dashboard|tasks\.my)$/.test(h)), 'القايمة: مركز المتابعة ومهامي بيفتحوا الشاشات الجديدة');
  const today = v.today;
  eq(await page.inputValue('#taskDate'), today, 'اليوم الافتراضي = النهارده');
  eq(await page.inputValue('#taskWho'), 'mine', 'بتفتح على «بتاعتي»');
  eq(await cards(), [ME], 'كارت واحد: أنا');
  ok(await page.$(`.task-card[data-who="${ME}"] .task-item[data-id="pA"]`), 'المشروع المعيّن ليّ ظاهر');
  ok(!(await page.$('.task-item[data-id="pB"]')), 'مشروع غيري مش ظاهر في «بتاعتي»');
  ok(await page.$('#fctasks.fc-card') && await page.$('.fc-mini-row') && await page.$('.fc-task-bar'), 'نفس شكل كارت المهام القديم');
  ok(await page.$('#myApprovals') && await page.$('#myAlerts'), 'بانتظار اعتمادي وتنبيهاتي');

  console.log('[13م.2] إضافة مهمة ليّ، ولاسم مكتوب');
  await page.click('#btnTaskAdd'); await page.waitForSelector('#taskForm');
  eq(await page.inputValue('#tWhoUser'), v.me.id, 'المسؤول الافتراضي: أنا');
  await page.fill('#tText', 'متابعة توريد الحديد');
  await Promise.all([tasksResp(), page.click('#btnTaskSave')]); await settle(300);
  eq(await cardTexts(ME), ['متابعة توريد الحديد'], 'المهمة في كارتي');
  await page.click('#btnTaskAdd'); await page.waitForSelector('#taskForm');
  await page.selectOption('#tWhoUser', ''); await page.fill('#tWhoName', 'مهندس الموقع'); await page.fill('#tText', 'استلام الخرسانة');
  await Promise.all([tasksResp(), page.click('#btnTaskSave')]); await settle(300);
  eq(await cards(), [ME], 'مهمة الاسم التاني مش في «بتاعتي»');
  await Promise.all([tasksResp(), page.selectOption('#taskWho', 'all')]); await settle(300);
  eq((await cards()).sort(), [ME, 'مهندس الموقع'].sort(), '«كل المسؤولين»: الكارتين');
  ok(await page.$('.task-card[data-who="مهندس الموقع"] .task-item[data-id="pB"]'), 'مشروعه في كارته');
  await Promise.all([tasksResp(), page.selectOption('#taskWho', 'n:مهندس الموقع')]); await settle(300);
  eq(await cards(), ['مهندس الموقع'], 'مسؤول واحد');
  eq(await page.innerText('[data-stat="daily"]'), '2', 'مهام اليوم المكتوبة = 2');

  await page.goto(url + '/app/my-tasks'); await page.waitForSelector('#taskStats'); await settle(500);
  await page.goto(url + '/app/');
  adminTok = (await (await page.context().request.post(url + '/api/auth/login', { data: { username: 'admin', password: ADMIN_PW } })).json()).accessToken;
  // مهمة من القديمة (sync) باسمي ← بتظهر في «بتاعتي»
  eq((await api('POST', '/api/sync', { changes: [{ collection: 'dailyTasks', id: 'dt_legacy_e2e', op: 'upsert', baseRev: 0, set: { id: 'dt_legacy_e2e', who: ME, text: 'من القديمة', date: today, done: false, by: 'قديم', at: new Date().toISOString() } }] })).status, 200, 'القديمة كتبت مهمة');
  await Promise.all([tasksResp(), page.goto(url + '/app/my-tasks')]); await page.waitForSelector('#taskStats'); await settle(300);
  eq((await cardTexts(ME)).sort(), ['متابعة توريد الحديد', 'من القديمة'].sort(), 'مهمة القديمة في كارتي');

  console.log('[13م.2] «خلصت» والحذف');
  const id = (await api('GET', '/api/v1/my-tasks')).body.daily.find((t) => t.text === 'متابعة توريد الحديد').id;
  await Promise.all([tasksResp(), page.click(`.task-daily[data-id="${id}"] .task-done`)]); await settle(300);
  eq((await api('GET', '/api/v1/my-tasks')).body.daily.find((t) => t.id === id).done, true, 'اتعلّمت «خلصت»');
  ok(await page.$(`.task-daily.is-done[data-id="${id}"]`), 'شكل «خلصت» زي القديمة');
  await Promise.all([tasksResp(), page.click(`.task-daily[data-id="${id}"] .task-del`)]); await settle(300);
  ok(!(await page.$(`.task-daily[data-id="${id}"]`)), 'اتحذفت');
  ok(!(await api('GET', '/api/v1/my-tasks?scope=all')).body.daily.some((t) => t.id === id), 'اتحذفت من السيرفر');

  console.log('[13م.2] يوم تاني');
  await page.click('#btnTaskAdd'); await page.waitForSelector('#taskForm');
  await page.fill('#tText', 'مهمة بكرة'); await page.fill('#tDate', '2030-01-15');
  await Promise.all([tasksResp(), page.click('#btnTaskSave')]); await settle(300);
  eq(await page.inputValue('#taskDate'), '2030-01-15', 'الشاشة راحت ليوم المهمة');
  eq(await cardTexts(ME), ['مهمة بكرة'], 'مهام اليوم ده بس');
  await Promise.all([tasksResp(), page.click('#btnTaskToday')]); await settle(300);
  eq(await page.inputValue('#taskDate'), today, 'زرار «النهارده»');

  console.log('[13م.2] مركز المتابعة: كارت المهام وآخر العمليات');
  await page.goto(url + '/app/section/tasks'); await page.waitForSelector('#dashTasks', { timeout: 20000 }); await settle(300);
  const mineOpen = (await api('GET', '/api/v1/my-tasks')).body.counts.mineOpen;
  eq(await page.innerText('#dashTasks [data-stat="mineOpen"]'), Number(mineOpen).toLocaleString('en-US'), 'المفتوح ليّ = «مهامي»');
  await page.goto(url + '/app/dashboard?tab=fin'); await page.waitForSelector('#dashLog .fc-log li'); ok(true, 'آخر العمليات (للمدير)'); await page.goto(url + '/app/section/tasks'); await page.waitForSelector('#dashTasksLink');
  await page.click('#dashTasksLink'); await page.waitForSelector('#taskStats'); ok(page.url().endsWith('/app/my-tasks'), 'الرابط بيفتح «مهامي»');

  console.log('[13م.2] الصلاحيات: «عرض فقط» بيقرا بس');
  eq((await api('POST', '/api/users', { username: 'mt_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  const p2err = []; p2.on('console', (m) => { if (m.type() === 'error') p2err.push(m.text()); });
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'mt_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForSelector('#dashFrom', { timeout: 20000 }); await p2.waitForTimeout(800);
  ok(!(await p2.$('#dashLog')), 'اللوحة: آخر العمليات للمدير بس'); await p2.goto(url + '/app/section/tasks'); await p2.waitForSelector('#dashTasks');
  await p2.goto(url + '/app/my-tasks'); await p2.waitForSelector('#taskStats'); await p2.waitForTimeout(400);
  ok(!(await p2.$('#btnTaskAdd')), 'مفيش «مهمة جديدة»');
  await p2.selectOption('#taskWho', 'all'); await p2.waitForTimeout(600);
  ok((await p2.$$('.task-card')).length >= 1 && (await p2.$$('.task-done:disabled')).length >= 1, 'بيشوف مهام الكل ومايقدرش يعلّم');
  ok(!p2err.some((x) => /40[0-9]/.test(x)), 'مفيش أخطاء طلبات في الكونسول', p2err);
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
