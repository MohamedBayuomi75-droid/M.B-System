// مسار المشروع التفاعلي (backlog #14): فتح المسار من القايمة، تخطي مرحلة بسبب، رفض/قبول المناقصة، تحذير التسليم.
// التشغيل: node tests-web/project-path-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let tok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) tok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok]);
  eq((await api('POST', '/api/sync', { changes: [{ collection: 'projects', id: 'pt1', op: 'upsert', baseRev: 0, set: { id: 'pt1', code: 'PRJ-001', name: 'مشروع المسار', status: 'المناقصة وترسية المشروع' } }] })).status, 200, 'بذر المشروع');
  page.on('dialog', (d) => { if (d.type() === 'prompt') void d.accept('سبب تجريبي'); else void d.accept(); });

  console.log('[#14] فتح المسار وتخطي المراحل السابقة');
  await page.goto(url + '/app/projects'); await page.waitForSelector('.btn-path-proj', { timeout: 20000 }); await settle(300);
  await page.click('.btn-path-proj'); await page.waitForSelector('#pathModal');
  ok((await page.textContent('#pathStatus')).includes('المناقصة'), 'الحالة = مرحلة المناقصة');
  await page.click('.btn-skip-stage[data-stage="study"]'); await settle(700);
  await page.click('.btn-skip-stage[data-stage="docs"]'); await settle(700);
  eq(await page.$$eval('.path-step[data-status="skipped"]', (x) => x.length) > 0, true, 'خطوات متخطاة');

  console.log('[#14] رفض ثم إعادة فتح ثم قبول العرض');
  await page.click('.btn-p-reject'); await settle(800);
  ok((await page.textContent('#pathStance')).includes('مرفوض'), 'موقف مرفوض');
  ok((await page.textContent('#pathStatus')).includes('ملغي'), 'الحالة ملغي');
  await page.click('.path-step[data-status="rejected"] .btn-p-reopen'); await settle(800);
  await page.click('.btn-p-accept'); await settle(900);
  ok((await page.textContent('#pathStance')).includes('مقبول'), 'موقف مقبول');
  ok((await page.$$eval('#pathHistory li', (x) => x.length)) >= 3, 'سجل المسار فيه الأحداث');
  await page.click('.modal-close'); await settle(300);
  const p = (await api('GET', '/api/v1/projects/pt1')).body;
  eq(p.tenderStance, 'accepted', 'اتحفظ في السيرفر');

  console.log('[#14] تحذير التسليم الابتدائي (تحذير مش منع)');
  const hc = await api('GET', '/api/v1/field-items/handover-check?projectId=pt1&step=prelim_hand');
  eq(hc.status, 200, 'handover-check شغال');
  console.log('[#2] تفضيل الأعمدة (إخفاء/إظهار + حفظ + الأصلي)');
  await page.goto(url + '/app/projects'); await page.waitForSelector('#projTable'); await settle(800);
  const nth = await page.$$eval('#projTable thead th', (x) => x.length);
  await page.click('.pt-layout'); await settle(300);
  await page.locator('.pt-col').nth(1).uncheck(); await settle(300);
  eq(await page.$$eval('#projTable thead th.col-hidden', (x) => x.length), 1, 'عمود واحد مخفي');
  eq(await page.$$eval('#projTable tbody tr:first-child td.col-hidden', (x) => x.length), 1, 'نفس العمود مخفي في الصفوف');
  await page.reload(); await page.waitForSelector('#projTable'); await settle(1500);
  eq(await page.$$eval('#projTable thead th.col-hidden', (x) => x.length), 1, 'التفضيل اتحفظ بعد إعادة التحميل');
  await page.click('.pt-layout'); await page.click('.pt-layout-reset'); await settle(300);
  eq(await page.$$eval('#projTable thead th.col-hidden', (x) => x.length), 0, 'الأصلي بيرجّع كل الأعمدة');
  ok(nth > 3, 'الجدول فيه أعمدة');
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
