// أدوات التصدير/الطباعة المشتركة لصفحات الموارد البشرية والمشاريع (13م.7ب): Excel بيطابق الجدول المعروض.
// التشغيل: node tests-web/hr-tools-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, '../tests-merge/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, '../tests-merge/lib'));
const W = (id, o) => Object.assign({ id, extraFields: [], attachments: [] }, o);
const seed = {
  users: [baseUser], schemaVersion: 9,
  projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }],
  workers: [W('w1', { code: 'WRK-001', name: 'محمد علي', workerType: 'temporary', type: 'temporary', status: 'active', dailyWage: 300 }),
    W('w2', { code: 'WRK-002', name: 'أحمد محمود', workerType: 'company', type: 'company', status: 'active', salary: 6000 })],
};
(async () => {
  const { browser, page, base, errors } = await openWebApp(seed);
  const settle = (ms = 500) => page.waitForTimeout(ms);
  const dl = async (sel) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click(sel)]); return d; };

  console.log('[13م.7ب] العمال');
  await page.goto(base + '/app/workers'); await page.waitForSelector('#wkBoards .entity-dept-board');
  await page.click('#wkBoards .entity-dept-board[data-dept=""]'); await page.waitForSelector('#wkTable tbody tr[data-id]'); await settle();
  ok((await page.$('.pt-print')) !== null, 'زر الطباعة في العمال');
  eq(await page.isEnabled('.pt-xlsx'), true, 'Excel شغال');
  ok((await dl('.pt-xlsx')).suggestedFilename().length > 0, 'تنزيل Excel العمال');

  console.log('[13م.7ب] المشاريع');
  await page.goto(base + '/app/projects'); await page.waitForSelector('#projTable tbody tr'); await settle();
  ok((await dl('.pt-xlsx')).suggestedFilename().length > 0, 'تنزيل Excel المشاريع');
  ok((await page.$('.pt-print')) !== null, 'زر الطباعة في المشاريع');

  console.log('[13م.7ب] الإجازات');
  await page.goto(base + '/app/leaves'); await page.waitForSelector('#lvTable'); await settle();
  ok((await page.$('.pt-xlsx')) !== null && (await page.$('.pt-print')) !== null, 'أزرار الأدوات في الإجازات');

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
