// الأرشيف المركزي (المرحلة 2): اللوحة والبحث المركزي، ومجلدات الأقسام، والرفع والمعاينة والإصدارات، والسلة، وعزل الصلاحيات. بيانات تجريبية بس.
// التشغيل: node tests-web/document-archive-e2e.js (build للسيرفر والواجهة + PostgreSQL). SHOTS=مجلد لحفظ صور الشاشات.
'use strict';
const path = require('path');
const zlib = require('zlib');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
function png() {
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(4))), chunk('IEND', Buffer.alloc(0))]);
}
/** PDF صغير سليم بصفحة واحدة وجدول مراجع صحيح */
function pdf(text) {
  const stream = `BT /F1 28 Tf 60 700 Td (${text}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  return Buffer.from(out + `xref\n0 6\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`, 'latin1');
}
(async () => {
  const { browser, page, base: url, errors } = await openWebApp({
    users: [baseUser], schemaVersion: 9, projects: [{ id: 'p1', name: 'برج النيل', code: 'PRJ-1' }, { id: 'p2', name: 'مدرسة الواحة', code: 'PRJ-2' }],
    'ledger.suppliers': [{ id: 'sup1', name: 'مؤسسة الأسمنت التجريبية', taxId: '', openingBalance: 0, extraFields: [], attachments: [] }],
    'ledger.payments': [{ id: 'pay1', supplierId: 'sup1', date: '2026-12-01', direction: 'pay', method: 'نقدي', amount: 100, attachments: [] }],
    'warehouses.locations': [{ id: 'LOC-01', name: 'المخزن الرئيسي' }], equipment: [{ id: 'eq1', name: 'حفار 1', code: 'EQ-1' }], drivers: [{ id: 'd1', name: 'سائق تجريبي', code: 'D-1' }],
  });
  let tok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) tok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok]);
  const shot = async (name) => { if (process.env.SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: !/modal/.test(name) }); } };
  const text = (sel) => page.innerText(sel);
  let answer = true; page.on('dialog', (d) => { void (answer ? d.accept() : d.dismiss()); });

  console.log('[الأرشيف] اللوحة');
  await page.goto(url + '/app/section/archive'); await page.waitForSelector('#sectionBoards [data-board="company.docs"] .hrh-num', { timeout: 20000 });
  const boards = await page.$$eval('#sectionBoards > .hrh-card', (x) => x.map((c) => c.dataset.board));
  eq(boards.join(), 'company.docs,archive.projects,archive.supply,archive.equipment,archive.subcontractors,archive.safety,clients.archive,archive,accounts.archive,archive.trash', 'كروت الأقسام بالترتيب');
  eq(await page.$$eval('[data-board="archive.supply"] [data-chip]', (x) => x.map((c) => c.dataset.chip).join()), 'ledger.archive,warehouses.archive', 'أرشيف الموردين والمخازن القديم جوه كارت القسم');
  await page.waitForSelector('[data-board="archive"] [data-chip="hrTrash"]'); ok(true, 'سلة ملفات الأفراد جوه كارت الموارد البشرية');
  await shot('01-home');

  console.log('[الشركة] مجلد ورفع بالبيانات');
  await page.click('[data-board="company.docs"] .hrh-link'); await page.waitForURL(/\/app\/archive\/company$/); await page.waitForSelector('#arcFolders .arc-card');
  eq(await page.$$eval('#arcFolders .arc-card', (x) => x.length), 7, 'سبع مجلدات للشركة');
  ok(/^أرشيف الشركة/.test(await page.title()), 'عنوان التبويب باسم القسم');
  await shot('02-company');
  await page.click('[data-folder="company:tax-card"]'); await page.waitForSelector('#btnDocAdd'); await page.waitForSelector('#docTable');
  await page.click('#btnDocAdd'); await page.waitForSelector('#docForm');
  await page.click('#docSave'); ok(/اختار الملف/.test(await text('#docFormError')), 'مفيش حفظ من غير ملف');
  await page.setInputFiles('#docFile', { name: 'x.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }); ok(/غير مسموح/.test(await text('#docFormError')), 'نوع ملف مرفوض');
  await page.setInputFiles('#docFile', { name: 'بطاقة.pdf', mimeType: 'application/pdf', buffer: pdf('Tax card v1') });
  await page.fill('#docTitle', 'البطاقة الضريبية 2027'); await page.fill('#docType', 'بطاقة ضريبية'); await page.fill('#docIssue', '2026-12-01'); await page.fill('#docExpiry', '2026-11-01');
  await page.click('#docSave'); ok(/قبل تاريخ الإصدار/.test(await text('#docFormError')), 'الانتهاء قبل الإصدار مرفوض');
  await page.fill('#docExpiry', '2027-11-30');
  const look = await page.evaluate(() => {
    const px = (el) => { const s = getComputedStyle(el), r = el.getBoundingClientRect(); return [Math.round(r.height), s.borderTopLeftRadius].join(); };
    const m = document.querySelector('#docForm > .modal'), h = m.querySelector('.modal-header'), f = m.querySelector('.modal-footer').getBoundingClientRect(), b = m.getBoundingClientRect();
    return { fields: [...new Set([...m.querySelectorAll('input.input')].map(px))], head: getComputedStyle(h).backgroundImage, color: getComputedStyle(h.querySelector('h3')).color, foot: Math.round(b.bottom - f.bottom), inView: f.bottom <= innerHeight, toggles: /▼/.test(document.body.innerText), date: getComputedStyle(m.querySelector('#docIssue')).content && m.querySelector('#docIssue').dataset.text };
  });
  eq(look.fields.join('|'), '40,10px', 'الخانات 40px بحواف 10px'); ok(/rgb\(43, 38, 32\)/.test(look.head) && look.color === 'rgb(255, 255, 255)', 'هيدر النافذة داكن', look);
  ok(look.foot <= 1 && look.inView && !look.toggles, 'الفوتر ثابت تحت ومفيش ▼', look); eq(look.date, '1/12/2026', 'التاريخ يوم/شهر/سنة بأرقام إنجليزي');
  await shot('03-modal-upload');
  await page.click('#docSave'); await page.waitForSelector('#docForm', { state: 'detached' }); await page.waitForSelector('#docTable tbody tr[data-doc]');
  const no = await page.getAttribute('#docTable tbody tr', 'data-doc'); ok(/^CO-\d{4}-000001$/.test(no), 'رقم ثابت CO', no);
  const row = await text('#docTable tbody tr'); ok(/البطاقة الضريبية 2027/.test(row) && /1\/12\/2026/.test(row) && /30\/11\/2027/.test(row), 'البيانات في الجدول', row);
  await shot('04-folder');

  console.log('[المعاينة] PDF وصورة وإصدارات');
  const viewer = await page.evaluate(() => navigator.pdfViewerEnabled !== false), PDF = viewer ? '#attPreview iframe' : '#docNoPdf'; // كروميوم المصغّر من غير عارض PDF
  let downloads = 0; page.on('download', () => { downloads++; });
  await page.click('.btn-doc-view'); await page.waitForSelector(PDF);
  if (viewer) ok(/^blob:/.test(await page.getAttribute(PDF, 'src')), 'الـ PDF بيتعرض من blob');
  await page.waitForTimeout(1200); eq(downloads, 0, 'المعاينة من غير تنزيل'); await shot('05-modal-pdf');
  await page.setInputFiles('#docNewVersion', { name: 'بطاقة-2.png', mimeType: 'image/png', buffer: png() });
  await page.waitForSelector('#attPreview img'); await page.waitForSelector('#docVersions [data-v="2"].on');
  eq(await page.$$eval('#docVersions button', (x) => x.map((b) => b.dataset.v).join()), '2,1', 'سجل الإصدارات');
  await page.click('#docVersions [data-v="1"]'); await page.waitForSelector(PDF); ok(true, 'فتح الإصدار القديم');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#docDownload')]); eq(dl.suggestedFilename(), 'بطاقة.pdf', 'زرار التنزيل بينزّل الإصدار المفتوح');
  await page.keyboard.press('Escape'); await page.waitForSelector('#attPreview', { state: 'detached' });
  await page.waitForFunction(() => /v2/.test(document.querySelector('#docTable tbody tr')?.innerText || '')); eq(await page.getAttribute('#docTable tbody tr', 'data-doc'), no, 'الإصدار الأحدث بنفس الرقم');

  console.log('[المجلدات] المخزن والسلامة والمشروع');
  await page.goto(url + '/app/archive/supply'); await page.waitForSelector('[data-folder="supplier:sup1"]');
  await page.click('[data-tab="warehouse"]'); await page.waitForSelector('[data-folder="warehouse:LOC-01"]'); await page.click('[data-folder="warehouse:LOC-01"]');
  await page.click('#btnDocAdd'); await page.setInputFiles('#docFile', { name: 'محضر.png', mimeType: 'image/png', buffer: png() }); await page.click('#docSave');
  await page.waitForSelector('#docTable tr[data-doc^="SUP-"]'); ok(true, 'أول مستند بيفعّل مجلد المخزن وياخد رقم SUP');
  await page.goBack(); await page.waitForSelector('[data-folder="warehouse:LOC-01"]'); ok(await page.$('[data-tab="warehouse"].btn-primary'), 'الرجوع لنفس التبويب');
  await page.goto(url + '/app/archive/folder/safety:p1'); await page.waitForSelector('#arcSubs [data-sub="permits"]'); await page.click('#arcSubs [data-sub="permits"]');
  await page.click('#btnDocAdd'); await page.waitForSelector('#docForm .mbs-tr'); ok(/التصاريح/.test(await text('#docForm .mbs-tr')), 'مكان الحفظ على القسم المفتوح');
  await page.setInputFiles('#docFile', { name: 'تصريح.pdf', mimeType: 'application/pdf', buffer: pdf('Permit') }); await page.fill('#docTitle', 'تصريح حفر'); await page.click('#docSave');
  await page.waitForSelector('#docTable tr[data-doc^="HSE-"]');
  await page.goto(url + '/app/archive/folder/project:p1'); await page.waitForSelector('#docTable tr[data-doc^="HSE-"]'); ok(await page.$('#arcSubs [data-sub="HSE"]'), 'مجلد المشروع بيجمع مستندات السلامة');
  await page.click('#btnDocAdd'); await page.setInputFiles('#docFile', { name: 'خطاب.pdf', mimeType: 'application/pdf', buffer: pdf('Letter') }); await page.fill('#docTitle', 'خطاب الموقع'); await page.click('#docSave');
  await page.waitForSelector('#docTable tr[data-doc^="PRJ-"]'); await shot('06-project');

  console.log('[البحث المركزي]');
  await page.goto(url + '/app/section/archive'); await page.waitForSelector('#arcProject', { state: 'attached' });
  await page.waitForFunction(() => document.querySelector('[data-board="company.docs"] .hrh-num')?.textContent === '1');
  await page.fill('#arcQ', no); await page.waitForSelector(`#arcResults tr[data-doc="${no}"]`); eq(await page.$$eval('#arcResults tr[data-doc]', (x) => x.length), 1, 'بحث بالرقم');
  ok(!(await page.$('#sectionBoards')), 'النتايج مكان الكروت'); await shot('07-search');
  await page.fill('#arcQ', 'تصريح'); await page.waitForSelector('#arcResults tr[data-doc^="HSE-"]'); ok(true, 'بحث بالاسم');
  await page.click('#arcResults .arc-open'); await page.waitForSelector(PDF); await page.click('#docClose');
  await page.click('#arcClear'); await page.waitForSelector('#sectionBoards');
  const pick = async (id, label) => { await page.click(`#arcSearchBar mb-select:has(#${id}) .mbs-tr`); await page.click(`#arcSearchBar .mbs-opt:has-text("${label}")`); };
  await pick('arcProject', 'برج النيل'); await page.waitForSelector('#arcResults tr[data-doc]'); eq(await page.$$eval('#arcResults tr[data-doc]', (x) => x.length), 2, 'فلتر المشروع');
  await pick('arcSection', 'السلامة'); await page.waitForFunction(() => document.querySelectorAll('#arcResults tr[data-doc]').length === 1); ok(true, 'فلتر القسم مع المشروع');
  await page.reload(); await page.waitForSelector('#arcResults tr[data-doc^="HSE-"]'); ok(/section=safety/.test(page.url()), 'الفلاتر محفوظة في الرابط');
  await page.fill('#arcTo', '2020-01-01'); await page.waitForSelector('#arcResults .table-empty'); ok(true, 'فلتر التاريخ');

  console.log('[السلة] نقل واسترجاع وحماية المحاسبة');
  await page.goto(url + '/app/archive/folder/company:tax-card'); await page.waitForSelector('.btn-doc-trash');
  answer = false; await page.click('.btn-doc-trash'); eq(await page.$$eval('#docTable tr[data-doc]', (x) => x.length), 1, 'إلغاء التأكيد مابينقلش');
  answer = true; await page.click('.btn-doc-trash'); await page.waitForSelector('#docTable .table-empty');
  await page.goto(url + '/app/archive/trash'); await page.waitForSelector(`#docTrashTable tr[data-doc="${no}"]`); ok(!/حذف نهائي/.test(await text('#arcTrashPage')), 'مفيش حذف نهائي'); await shot('08-trash');
  await page.click('.btn-doc-restore'); await page.waitForSelector('#docTrashTable .table-empty');
  await page.goto(url + '/app/archive/folder/company:tax-card'); await page.waitForSelector(`#docTable tr[data-doc="${no}"]`); ok(true, 'رجع مكانه بنفس الرقم');
  // دفعة مورد مسجّلة: مستندها محمي
  await page.goto(url + '/app/supplier-payments'); await page.waitForSelector('[data-viewpay="pay1"]'); await page.click('[data-viewpay="pay1"]'); await page.waitForSelector('#attUpload', { state: 'attached' });
  await page.setInputFiles('#attUpload', { name: 'إيصال.png', mimeType: 'image/png', buffer: png() }); await page.waitForSelector('#attList li[data-id] .arc-no'); ok(/^SUP-/.test(await text('#attList .arc-no')), 'رقم المستند في لوحة المرفقات');
  await page.click('.att-view'); await page.waitForSelector('#attPreview img'); await shot('09-modal-over-modal'); await page.click('#docClose');
  await page.goto(url + '/app/archive/folder/supplier:sup1'); await page.waitForSelector('#docTable tr[data-doc] .arc-locked'); ok(!(await page.$('.btn-doc-trash')), 'مستند الدفعة محمي: مفيش نقل للسلة'); await shot('10-protected');
  ok(/دفعة مورد — مؤسسة الأسمنت/.test(await text('#docTable tr[data-doc]')), 'الدفعة باسم موردها');
  const id = await page.getAttribute('#docTable tr[data-doc]', 'data-id'); eq((await api('DELETE', '/api/v1/documents/' + id)).status, 409, 'والسيرفر بيرفض');

  console.log('[الشكل] عرض الموبايل');
  await page.setViewportSize({ width: 390, height: 800 });
  for (const p of ['section/archive', 'archive/company', 'archive/supply', 'archive/folder/company:tax-card', 'archive/trash']) {
    await page.goto(url + '/app/' + p); await page.waitForSelector('#sectionBoards, #arcFolders, #docTable, #docTrashTable'); await page.waitForTimeout(300);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'من غير خروج برة الشاشة: ' + p);
  }
  await page.goto(url + '/app/archive/folder/company:tax-card'); await page.click('.btn-doc-view'); await page.waitForSelector('#attPreview img'); await shot('11-modal-mobile');
  ok(await page.evaluate(() => { const r = document.querySelector('#attPreview .modal-footer').getBoundingClientRect(); return r.bottom <= innerHeight && r.width <= innerWidth; }), 'فوتر المعاينة ظاهر على الموبايل');
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
