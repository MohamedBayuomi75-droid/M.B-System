// «تفاصيل المشروع»: /app/projects/:id — بيتفتح من 👁️، والأرقام من السيرفر، وفلتر الفترة والنوع، والطباعة. بيانات صناعية.
// التشغيل: node tests-web/project-details-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const P = 'مشروع الشروق';
  const R = (id, o) => Object.assign({ id, extraFields: [], attachments: [] }, o);
  const W = (id, pid, o) => Object.assign({ id, personType: 'worker', personKind: 'worker', personId: pid, workerId: pid, status: 'present', days: 1, deduction: 0, notes: '', project: P }, o);
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [{ id: 'pA', code: 'PRJ-001', name: P, status: 'active', budget: 1000, value: 5000, customerName: 'عميل تجريبي' }],
    workers: [R('w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 300 })],
    employees: [R('e1', { code: 'EMP-001', name: 'مهندس سيد', status: 'active', project: P, position: 'مهندس موقع', projectSince: '2026-01-10' })],
    equipment: [R('q1', { code: 'EQ-001', name: 'لودر', status: 'active', dailyCost: 1000 })],
    equipmentDaily: [{ id: 'ed1', equipmentId: 'q1', date: '2026-03-02', days: 1, project: P }],
    workerAttendance: [W('a1', 'w1', { date: '2026-03-01', dayWage: 300, days: 1.5 }), W('a2', 'w1', { date: '2026-04-01', dayWage: 300 })],
    costs: [{ id: 'cs1', personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 75, item: 'مواصلات', project: P, notes: '' }],
    expenses: [{ id: 'x1', date: '2026-03-07', project: P, amount: 100, type: 'نثريات', notes: '' }, { id: 'x2', date: '2026-03-08', project: P, personKind: 'worker', personId: 'w1', amount: 50, notes: 'سلفة' }],
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  await page.goto(url + '/app/projects'); await page.waitForSelector('.btn-view-proj');
  await page.click('.btn-view-proj'); await page.waitForSelector('#pdCards .stat-card'); await page.waitForSelector('#pdHead .stat-card'); await page.waitForSelector('#pdPath');
  ok(/\/app\/projects\/pA$/.test(page.url()), 'زرار 👁️ بيفتح تفاصيل المشروع');
  const text = async (sel) => (await page.innerText(sel)).replace(/\s+/g, ' ').trim();
  const sec = (t) => text(`table[data-sec="${t}"]`);
  ok(/عميل تجريبي/.test(await text('#pdSub')), 'العميل في العنوان');
  ok(/1,925/.test(await text('#pdCards')), 'إجمالي التكلفة = 450+300+1000+75+100');
  ok(/1,925.*التكلفة \(كل المدة\)/.test(await text('#pdHead')) && /3,075.*الربحية التقديرية/.test(await text('#pdHead')), 'أرقام الداشبورد');
  ok(/1,925/.test(await sec('دفتر حركات المشروع')), 'مجموع الدفتر = التكلفة');
  ok(/مهندس سيد/.test(await sec('مهندسو المشروع')) && /عامل أول/.test(await sec('العمالة')) && /لودر/.test(await sec('المعدات على المشروع')), 'المهندسين والعمالة والمعدات');
  ok(/50/.test(await sec('سلف على المشروع (مش ضمن التكلفة)')), 'السلف برّه التكلفة');
  ok(/-1,925.*صافي التحصيل|صافي التحصيل.*1,925-|صافي التحصيل.*-1,925/.test((await text('#pdProfit')).replace(/[\u061c\u200e\u200f]/g, '')), 'صافي التحصيل');
  await page.selectOption('#pdType', 'equip'); await page.waitForFunction(() => /\(1\)/.test(document.querySelector('table[data-sec="دفتر حركات المشروع"]')?.innerText ?? ''), null, { timeout: 5000 }).catch(() => {});
  ok(/\(1\)/.test(await sec('دفتر حركات المشروع')), 'فلتر النوع');
  await page.click('#pdClear'); await page.waitForTimeout(300);
  await page.selectOption('#pdPreset', 'custom');
  await page.fill('#pdFrom', '2026-04-01'); await page.dispatchEvent('#pdFrom', 'change');
  await page.waitForFunction(() => /\(1\)/.test(document.querySelector('table[data-sec="دفتر حركات المشروع"] tfoot').innerText));
  ok(/300/.test(await text('#pdCards')), 'فلتر الفترة');
  await page.click('#btnPrintProj');
  const doc = await page.waitForSelector('iframe[aria-hidden="true"]', { state: 'attached' });
  ok((await doc.getAttribute('srcdoc')).includes('تفاصيل المشروع'), 'الطباعة');
  await page.goto(url + '/app/reports/projects'); await page.getByRole('link', { name: P }).click(); await page.waitForSelector('#pdCards');
  ok(/\/app\/projects\/pA$/.test(page.url()), 'اسم المشروع في التقرير بيفتح تفاصيله');
  console.log('[المسار]');
  await page.goto(url + '/app/projects/pA'); await page.waitForSelector('#pdSteps .pd-step');
  ok((await page.$$('#pdPath .pd-stage')).length > 5, 'المراحل على الخط');
  await page.click('.pd-stage[data-stage="study"]');
  await page.click('.pd-step[data-step="survey_works"] .pd-details'); await page.waitForSelector('#stepModal');
  await page.fill('#stStart', '2026-03-01'); await page.fill('#stResp', 'مهندس سيد'); await page.fill('#stComment', 'ملاحظة تجريبية');
  await page.click('#stAddComment'); await page.waitForSelector('#stComments .pd-cm-del');
  await page.click('.pd-cm-del'); await page.waitForSelector('.pd-cm-restore'); await page.click('.pd-cm-restore'); await page.waitForSelector('.pd-cm-del');
  ok(true, 'تعليق: إضافة وحذف واسترجاع');
  await page.setInputFiles('#attUpload', { name: 'محضر.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await page.waitForSelector('#attList li[data-id]');
  ok(true, 'رفع مرفق على الخطوة');
  await page.click('#stSave'); await page.waitForSelector('#stepModal', { state: 'detached' });
  ok(/مهندس سيد/.test(await text('.pd-step[data-step="survey_works"]')), 'بيانات الخطوة اتحفظت');
  await page.waitForSelector('.pd-step[data-step="survey_works"] .pd-files');
  ok(/💬 1/.test(await text('.pd-step[data-step="survey_works"]')), 'عدد المرفقات والتعليقات على الكارت');
  await page.click('.pd-step[data-step="survey_works"] .pd-complete');
  await page.waitForSelector('.pd-step[data-step="survey_works"][data-status="done"]');
  ok(/[1-9]/.test(await page.innerText('#pdProgress')), 'نسبة التقدم');
  ok(/إتمام خطوة/.test(await text('#pdTimeline')), 'الجدول الزمني');
  await page.click('#pdHistoryBtn'); await page.waitForFunction(() => /تعديل بيانات خطوة/.test(document.querySelector('#pdHistory')?.innerText ?? ''), null, { timeout: 5000 }).catch(() => {}); ok(/تعديل بيانات خطوة/.test(await text('#pdHistory')), 'السجل');
  await page.click('.pd-stage[data-stage="docs"]'); await page.waitForFunction(() => document.querySelector('#pdSteps .pd-step') && !document.querySelector('.pd-step[data-step="survey_works"]'), null, { timeout: 5000 }).catch(() => {}); ok((await page.$$('#pdSteps .pd-step')).length > 0 && !(await page.$('.pd-step[data-step="survey_works"]')), 'اختيار مرحلة بيعرض خطواتها');
  console.log('[التصدير والنتيجة]');
  ok(/خسارة/.test(await text('#pdProfit')) && /رابح/.test(await text('#pdProfit')), 'عمود النتيجة');
  for (const [btn, ext] of [['#btnProjCsv', '.csv'], ['#btnProjXlsx', '.xlsx']]) {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(btn)]);
    ok(dl.suggestedFilename().endsWith(ext), 'تصدير ' + ext);
  }
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  eq(errors, [], 'من غير أخطاء');
  await browser.close();
  summary();
})().catch((e) => { console.error(e); process.exit(1); });
