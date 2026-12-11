// صرف الوقود وأرشيف الموارد البشرية وسلته (13م.4د، DEC-0156 م-2): الشاشات والنوافذ والسلة، والأسماء القديمة (fuel/documents/departments)،
// والواجهة القديمة شايفة نفس السجلات، و«عرض فقط». التشغيل: node tests-web/fuel-archive-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  page.on('dialog', (d) => d.accept());
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const texts = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((x) => x.textContent.trim()), sel);

  eq((await api('POST', '/api/sync', {
    changes: [
      up('projects', 'pA', { name: 'مشروع ألف' }),
      up('departments', 'dw1', { name: 'عمالة عامة', kind: 'workers', system: true }),
      up('drivers', 'd1', { code: 'DRV-001', name: 'سواق أول', status: 'active' }),
      up('equipment', 'q1', { code: 'EQ-001', name: 'لودر كبير', status: 'active', fuelPrice: 12.5, projectId: 'pA', project: 'مشروع ألف' }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', departmentId: 'dw1', attachments: [{ id: 'a1', name: 'بطاقة.pdf', path: '/x/a1.pdf', addedAt: '2026-01-02' }] }),
      up('archiveTrash', 'tr1', { kind: 'worker', personId: 'w1', name: 'عامل أول', code: 'WRK-001', sectionName: 'عمالة عامة', deletedAt: '2026-03-01T10:00:00Z', attachments: [{ id: 'a3', name: 'جديد.pdf', path: '/x/a3.pdf' }] }),
      up('archiveTrash', 'tr2', { kind: 'driver', personId: 'gone', name: 'سائق محذوف', code: 'DRV-099', sectionName: '', deletedAt: '2026-02-01T10:00:00Z', attachments: [], entity: { id: 'gone', name: 'سائق محذوف', code: 'DRV-099' } }),
    ],
  })).status, 200, 'بيانات مصطنعة');

  console.log('[13م.4د] الأسماء القديمة');
  for (const [from, to] of [['fuel', 'fuel-logs'], ['documents', 'hr-archive'], ['departments', 'hr-home']]) {
    await page.goto(url + '/app/' + from); await page.waitForURL('**/app/' + to, { timeout: 15000 });
    ok(page.url().includes('/app/' + to), `/${from} ← ${to}`);
  }

  console.log('[13م.4د] صرف الوقود');
  await page.goto(url + '/app/fuel-logs'); await page.waitForSelector('#flTable', { timeout: 20000 }); await settle(300);
  eq(await page.innerText('#flCount'), '0', 'مفيش سجلات');
  await page.click('#btnAddFuel'); await page.waitForSelector('#flModal');
  await page.selectOption('#flEq', 'q1'); await settle(150);
  eq(await page.inputValue('#flPrice'), '12.5', 'سعر الوقود من المعدة');
  eq(await page.inputValue('#flProject'), 'مشروع ألف', 'مشروع المعدة');
  await page.selectOption('#flDrv', 'd1');
  await page.fill('#flLitersIn', '40.25'); await settle(100);
  eq(await page.inputValue('#flCost'), '503.125', 'التكلفة التلقائية لترات × سعر');
  await page.fill('#flHours', '6');
  await Promise.all([page.waitForResponse((x) => x.url().endsWith('/api/v1/fuel') && x.request().method() === 'POST'), page.click('#btnSaveFl')]); await settle(500);
  ok(!(await page.$('#flModal')), 'اتحفظ');
  eq(await page.innerText('#flCount'), '1', 'سجل واحد');
  eq(await texts('#flTable tbody tr td:nth-child(2)'), ['لودر كبير'], 'اسم المعدة');
  eq(await texts('#flTable tbody tr td:nth-child(4)'), ['سواق أول'], 'السائق');
  const ct = await page.innerText('#flCostTotal'); ok(/503/.test(ct.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))), 'إجمالي التكلفة ' + ct);
  // لترات من غير قيمة = رفض، والتكلفة المكتوبة بإيد المستخدم بتتقدّم
  await page.click('#btnAddFuel'); await page.waitForSelector('#flModal');
  await page.selectOption('#flEq', 'q1'); await page.click('#btnSaveFl'); await settle(200);
  ok(await page.$('#flModal'), 'من غير لترات: النافذة تفضل مفتوحة');
  await page.fill('#flLitersIn', '10'); await page.fill('#flCost', '70');
  await Promise.all([page.waitForResponse((x) => x.url().endsWith('/api/v1/fuel') && x.request().method() === 'POST'), page.click('#btnSaveFl')]); await settle(500);
  eq(await page.innerText('#flCount'), '2', 'سجلين');
  const fl = (await api('GET', '/api/v1/fuel')).body;
  eq(fl.list.map((x) => x.cost).sort((a, b) => a - b), [70, 503.125], 'التكلفة المكتوبة بتتقدّم');

  console.log('[13م.4د] صرف وقود من صفحة المعدات (add=1)');
  await page.goto(url + '/app/equipment'); await page.waitForSelector('.entity-dept-board', { timeout: 20000 }); await page.click('.entity-dept-board >> nth=0'); await page.waitForSelector('#btnEqFuel', { timeout: 20000 });
  await page.click('#btnEqFuel'); await page.waitForSelector('#flModal', { timeout: 15000 });
  ok(page.url().includes('/app/fuel-logs'), 'فتح شاشة الوقود بالنافذة');
  await page.click('#flModal .modal-close');

  console.log('[13م.4د] الواجهة القديمة شايفة نفس السجلات');
  await page.goto(url + '/app/'); await page.evaluate(() => window.__loadData()); await page.waitForFunction(() => typeof DATA !== 'undefined' && (DATA.fuelLogs || []).length === 2 && (DATA.archiveTrash || []).length === 2, null, { timeout: 15000 });
  ok(true, 'fuelLogs وarchiveTrash في DATA');
  adminTok = await page.evaluate(() => WebSession.token());

  console.log('[13م.4د] الحذف');
  await page.goto(url + '/app/fuel-logs'); await page.waitForSelector('#flTable', { timeout: 20000 }); await settle(300);
  await Promise.all([page.waitForResponse((x) => /\/api\/v1\/fuel\/.+/.test(x.url()) && x.request().method() === 'DELETE'), page.click('.btn-del-fl >> nth=0')]); await settle(500);
  eq(await page.innerText('#flCount'), '1', 'اتحذف');

  console.log('[13م.4د] الأرشيف: اللوحات والأقسام والمجلدات');
  await page.goto(url + '/app/hr-archive'); await page.waitForSelector('.arch-kind-board', { timeout: 20000 }); await settle(300);
  eq((await texts('.arch-kind-board .board-card-title')).length, 7, 'ست لوحات + السلة');
  ok((await page.innerText('#btnArchOpenTrash')).includes('2 عنصر'), 'عدد السلة');
  ok((await page.innerText('.arch-kind-board[data-arch-kind="worker"]')).includes('1 مجلد'), 'عدد مجلدات العمال');
  await page.click('.arch-kind-board[data-arch-kind="worker"]'); await page.waitForSelector('.arch-sec-board');
  const secs = await texts('.arch-sec-board .board-card-title'); ok(secs.slice(0, 2).join() === 'الكل,بدون قسم' && secs.includes('عمالة عامة'), 'أقسام العمال ' + secs.join('|'));
  await page.click('.arch-sec-board[data-arch-sec=""]'); await page.waitForSelector('.arch-folder-card');
  eq(await texts('.arch-folder-card .board-card-title'), ['عامل أول'], 'المجلد');
  await page.fill('#archQ', 'مش موجود'); await settle(700);
  eq((await texts('.arch-folder-card')).length, 0, 'البحث بيفلتر');
  await page.fill('#archQ', 'WRK-001'); await settle(700);
  await page.click('.btn-arch-open-folder'); await page.waitForSelector('#archFilesTable');
  eq(await texts('#archFilesTable tbody tr td:first-child'), ['بطاقة.pdf'], 'الملف القديم');
  ok(await page.$('#archNewFiles #attList'), 'لوحة المرفقات الجديدة (إصدارات)');
  await page.click('#btnArchBackPeople'); await page.click('#btnArchBackSecs'); await page.waitForSelector('.arch-sec-board');
  await page.click('#btnArchBackKinds'); await page.waitForSelector('#btnArchOpenTrash');
  await page.click('.arch-kind-board[data-arch-kind="project"]'); await page.waitForSelector('.arch-folder-card');
  eq(await texts('.arch-folder-card .board-card-title'), ['مشروع ألف'], 'المشاريع من غير أقسام');
  await page.click('#btnArchBackSecs'); await page.waitForSelector('#btnArchOpenTrash');

  console.log('[13م.4د] السلة: استرجاع وحذف نهائي');
  await page.click('#btnArchOpenTrash'); await page.waitForSelector('#archTrashTable');
  eq(await texts('#archTrashTable tbody tr td:nth-child(3)'), ['عامل أول', 'سائق محذوف'], 'عناصر السلة (الأحدث أولًا)');
  await Promise.all([page.waitForResponse((x) => /trash\/tr1\/restore/.test(x.url())), page.click('.btn-arch-restore[data-id="tr1"]')]); await settle(500);
  eq(await texts('#archTrashTable tbody tr td:nth-child(3)'), ['سائق محذوف'], 'اتشال من السلة');
  const fo = (await api('GET', '/api/v1/hr-archive/folder/worker/w1')).body;
  eq(fo.legacy.map((x) => x.name), ['بطاقة.pdf', 'جديد.pdf'], 'المرفقات رجعت للمجلد');
  await Promise.all([page.waitForResponse((x) => /trash\/tr2\/restore/.test(x.url())), page.click('.btn-arch-restore[data-id="tr2"]')]); await settle(500);
  eq((await api('GET', '/api/v1/hr-archive/folder/driver/gone')).status, 200, 'الكيان المحذوف اتعمل من النسخة');
  ok(await page.$('#archTrashTable tbody tr td[colspan]'), 'السلة فاضية');
  // عنصر جديد للحذف النهائي
  eq((await api('POST', '/api/sync', { changes: [up('archiveTrash', 'tr3', { kind: 'worker', personId: 'zz', name: 'للحذف', deletedAt: '2026-04-01T00:00:00Z', attachments: [] })] })).status, 200, 'عنصر للحذف النهائي');
  await page.goto(url + '/app/hr-archive'); await page.waitForSelector('#btnArchOpenTrash'); await page.click('#btnArchOpenTrash'); await page.waitForSelector('.btn-arch-purge');
  await Promise.all([page.waitForResponse((x) => /trash\/tr3/.test(x.url()) && x.request().method() === 'DELETE'), page.click('.btn-arch-purge[data-id="tr3"]')]); await settle(500);
  ok(await page.$('#archTrashTable tbody tr td[colspan]'), 'اتحذف نهائيًا');

  console.log('[13م.4د] «عرض فقط»');
  eq((await api('POST', '/api/sync', { changes: [up('archiveTrash', 'tr4', { kind: 'worker', personId: 'yy', name: 'لعرض فقط', deletedAt: '2026-05-01T00:00:00Z', attachments: [] })] })).status, 200, 'عنصر');
  eq((await api('POST', '/api/users', { username: 'fa_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  const p2err = []; p2.on('console', (m) => { if (m.type() === 'error') p2err.push(m.text()); });
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'fa_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForTimeout(1500);
  await p2.goto(url + '/app/fuel-logs'); await p2.waitForSelector('#flTable', { timeout: 20000 }); await p2.waitForTimeout(300);
  ok(await p2.$('#btnAddFuel:disabled') && await p2.$('.btn-del-fl:disabled'), 'الوقود: مفيش إضافة ولا حذف');
  await p2.goto(url + '/app/hr-archive'); await p2.waitForSelector('#btnArchOpenTrash'); await p2.click('#btnArchOpenTrash'); await p2.waitForSelector('#archTrashTable');
  ok(await p2.$('.btn-arch-restore:disabled'), 'الأرشيف: الاسترجاع متعطّل');
  ok(!(await p2.$('.btn-arch-purge')), 'الحذف النهائي مش ظاهر لغير مدير النظام');
  ok(!p2err.some((x) => /40[0-9]/.test(x)), 'مفيش أخطاء طلبات في الكونسول', p2err);
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
