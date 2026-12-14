// متابعة المواعيد من قسم «الاعتمادات والمهام»: المدير بيوزّع، والمسؤول بيغيّر الحالة بس. بيانات تجريبية.
// التشغيل: node tests-web/follow-ups-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const { browser, page, base: url, errors } = await openWebApp({ users: [baseUser], schemaVersion: 9 });
  const settle = (ms = 500) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  }, [m, u, body || null, adminTok]);
  const day = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  // افتح الشاشة الأول عشان التوكن يتاخد من طلباتها
  await page.goto(url + '/app/section/tasks'); await page.waitForSelector('#dashTasks', { timeout: 30000 }); await settle();
  eq((await api('POST', '/api/sync', { changes: [{ collection: 'equipment', id: 'fq1', op: 'upsert', baseRev: 0, set: { code: 'fq1', name: 'لودر تجريبي', status: 'working', vehicleLicenseExpiry: day(-10) } }] })).status, 200, 'معدة رخصتها منتهية');
  eq((await api('POST', '/api/users', { username: 'fu_v', password: 'Data#User#2026', name: 'سائق تجريبي', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');

  console.log('أقسام المتابعة');
  await page.goto(url + '/app/section/tasks'); await page.waitForSelector('.dz-depts summary', { timeout: 20000 }); await page.click('.dz-depts summary');
  const member = '.dz-member:has-text("سائق تجريبي")';
  await page.selectOption(member + ' select', 'fleet'); await page.waitForSelector(member + ' input:not([disabled])');
  await page.check(member + ' input'); await settle();
  ok(await page.isChecked(member + ' input'), 'سائق تجريبي رئيس قسم الحركة');
  console.log('التفويض');
  await page.waitForSelector('#dashDelegation select[name="to"]');
  await page.selectOption('#dashDelegation select[name="to"]', { label: 'سائق تجريبي' });
  await page.fill('#dashDelegation input[name="until"]', day(5)); await page.click('#dashDelegation [data-delegate]');
  await page.waitForSelector('#dashDelegation [data-cancel]');
  ok((await page.innerText('#dashDelegation .dg-row')).includes('سائق تجريبي'), 'التفويض ظاهر');
  await page.click('#dashDelegation [data-cancel]'); await page.waitForSelector('#dashDelegation .dg-row', { state: 'detached' });
  ok(true, 'اتلغى');
  console.log('المدير بيوزّع');
  // التكليف من تبويب القسم في مركز المتابعة
  await page.goto(url + '/app/dashboard?tab=equip'); await page.waitForSelector('.dz-row [data-follow]', { timeout: 20000 }); await settle();
  const row = '.dz-row[data-rule="equip-doc"]';
  await page.click(row + ' [data-follow]');
  await page.selectOption(row + ' select[name="owner"]', { label: 'سائق تجريبي' });
  await page.selectOption(row + ' select[name="priority"]', 'urgent');
  await page.fill(row + ' textarea[name="extra"]', 'خد الأوراق معاك');
  await page.click(row + ' [data-save]'); await page.waitForSelector(row + ' .dz-status'); await settle();
  const text = await page.innerText(row);
  ok(text.includes('سائق تجريبي') && text.includes('عاجل') && text.includes('خد الأوراق معاك') && text.includes('اتصعّدت للمدير'), 'السطر: المسؤول والأولوية والتعليمات والتصعيد', text);
  await page.goto(url + '/app/section/tasks'); await page.waitForSelector(row, { timeout: 20000 }); await settle();
  ok(true, 'المتابعة ظاهرة في قسم المهام');
  ok((await page.innerText('#dashTasks')).includes('رخصة معدة منتهية'), 'ظهرت في كارت المسؤول');

  console.log('المسؤول: الحالة بس');
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'fu_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForSelector('#dashFrom', { timeout: 20000 });
  await p2.goto(url + '/app/section/tasks'); await p2.waitForSelector('#dashTasks', { timeout: 20000 }); await p2.waitForTimeout(1200);
  await p2.waitForSelector(row + ' [data-follow]', { timeout: 20000 });
  await p2.click(row + ' [data-follow]');
  ok(!!(await p2.waitForSelector(row + ' select[name="dept"]:disabled', { timeout: 5000 }).catch(async () => { console.log(await p2.innerHTML(row + ' form').then((h) => h.slice(0, 400))); return null; })), 'رئيس القسم: يوزّع، ومايغيرش القسم');
  await p2.selectOption(row + ' select[name="status"]', 'done'); await p2.fill(row + ' input[name="note"]', 'خلصت الورق'); await p2.click(row + ' [data-save]');
  await p2.waitForTimeout(1200);
  eq((await api('GET', '/api/v1/follow-ups')).body.items[0].status, 'review', 'المكلَّف «خلصت» منه طلب تأكيد');
  await page.reload(); await page.waitForSelector(row + ' [data-follow]', { timeout: 20000 }); await settle();
  ok(!!(await page.$(row + ' [data-still]')), 'علامة «لسه قايم»: الرخصة لسه منتهية');
  await page.click(row + ' [data-follow]'); await page.click(row + ' [data-save]'); await page.waitForTimeout(1500);
  eq((await api('GET', '/api/v1/follow-ups')).body.items[0].status, 'done', 'اللي كلّف أكّد');
  await ctx.close();
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
