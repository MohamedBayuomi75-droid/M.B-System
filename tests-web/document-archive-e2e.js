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
  page.on('dialog', (d) => { void d.accept(); });

  console.log('[الأرشيف] اللوحة');
  await page.goto(url + '/app/section/archive'); await page.waitForSelector('#sectionBoards [data-board="company.docs"] .hrh-num', { timeout: 20000 });
  const boards = await page.$$eval('#sectionBoards > .hrh-card', (x) => x.map((c) => c.dataset.board));
  eq(boards.join(), 'company.docs,archive.projects,archive.supply,archive.equipment,archive.subcontractors,archive.safety,clients.archive,archive,accounts.archive,archive.trash', 'كروت الأقسام بالترتيب');
  eq(await page.$$eval('#sectionBoards [data-chip]', (x) => x.length), 0, 'مفيش وسوم لصفحات أرشيف قديمة');
  await page.waitForSelector('[data-board="archive.trash"] .hrh-num'); ok(true, 'سلة واحدة بعددها');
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
    return { fields: [...new Set([...m.querySelectorAll('input.input')].map(px))], head: getComputedStyle(m).backgroundImage, color: getComputedStyle(h.querySelector('h3')).color, foot: Math.round(b.bottom - f.bottom), inView: f.bottom <= innerHeight, toggles: /▼/.test(document.body.innerText), date: getComputedStyle(m.querySelector('#docIssue')).content && m.querySelector('#docIssue').dataset.text };
  });
  eq(look.fields.join('|'), '46,14px', 'الخانات 46px بحواف 14px'); ok(/rgb\(163, 76, 44\)/.test(look.head) && look.color === 'rgb(255, 255, 255)', 'شريط النافذة تيراكوتا', look);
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
  await page.goBack(); await page.waitForSelector('[data-folder="warehouse:LOC-01"]'); ok(await page.$('[data-tab="warehouse"].on'), 'الرجوع لنفس التبويب');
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
  await page.click('.btn-doc-trash'); await page.waitForSelector('#askBox'); ok(/بكل إصداراته/.test(await text('#askText')), 'سؤال التأكيد بشكل البرنامج'); await shot('08-modal-ask'); await page.click('#askNo'); await page.waitForSelector('#askBox', { state: 'detached' }); eq(await page.$$eval('#docTable tr[data-doc]', (x) => x.length), 1, 'إلغاء التأكيد مابينقلش');
  await page.click('.btn-doc-trash'); await page.click('#askYes'); await page.waitForSelector('#docTable .table-empty');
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

  console.log('[المرفقات] الأزرار الموحّدة في شاشات التشغيل');
  const dplus = (n) => { const d = new Date(Date.now() + n * 86400000); return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }); };
  const attach = async (scope, name) => { await page.waitForSelector(scope + ' #attUpload', { state: 'attached' }); await page.setInputFiles(scope + ' #attUpload', { name, mimeType: 'application/pdf', buffer: pdf('Doc') }); await page.waitForSelector(scope + ' #attList li[data-id] .arc-no'); return text(scope + ' #attList .arc-no'); };
  await page.goto(url + '/app/equipment?open=eq1'); ok(/^EQP-\d{4}-\d{6}$/.test(await attach('#eqDocs', 'رخصة.pdf')), 'بطاقة المعدة: رفع برقم EQP تلقائي');
  // تاريخ الانتهاء من نفس المكان
  await page.click('#eqDocs .att-data'); await page.waitForSelector('#docForm'); await page.fill('#docTitle', 'رخصة الحفار'); await page.fill('#docExpiry', dplus(10)); await shot('12-modal-equipment-data');
  await page.click('#docSave'); await page.waitForSelector('#eqDocs [data-expiry="soon"]'); ok(/باقي 10 أيام/.test(await text('#eqDocs')), 'تاريخ الانتهاء والأيام الباقية جنب المرفق'); await shot('13-modal-equipment');
  await page.click('#eqDocs .att-view'); await page.waitForSelector(PDF); ok(true, 'معاينة فورية من بطاقة المعدة'); await page.click('#docClose');
  await page.setInputFiles('#eqDocs [data-replace]', { name: 'رخصة-2.pdf', mimeType: 'application/pdf', buffer: pdf('v2') }); await page.waitForSelector('#eqDocs [data-version="2"]'); ok(await page.$('#eqDocs [data-version="1"]'), 'إصدار جديد والقديم محفوظ');
  await page.goto(url + '/app/person/driver/d1'); ok(/^HR-/.test(await attach('#pdDocs', 'رخصة سائق.pdf')), 'بطاقة السائق: رفع برقم ثابت');
  const S = '/api/v1/subcontractors', made = async (u, b) => { const r = await page.evaluate(async ([u, b, tok]) => { const x = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'arc-' + crypto.randomUUID() }, body: JSON.stringify(b) }); return { status: x.status, body: await x.json() }; }, [u, b, tok]); eq(r.status, 201, 'تجهيز ' + u); return r.body; };
  const sub = await made(S + '/parties', { name: 'مقاول الفواصل', specialty: 'فواصل' });
  await made(S + '/contracts', { subcontractorId: sub.id, projectId: 'p1', title: 'عقد فواصل', contractDate: '2027-01-01', retentionPct: '10', items: [{ description: 'فواصل', unit: 'م3', qty: '5', price: '20' }] });
  await page.goto(url + '/app/subcontractors'); await page.waitForSelector('text=مقاول الفواصل'); await page.click('text=مقاول الفواصل');
  ok(/^SUB-/.test(await attach('#ptDocs', 'سجل المقاول.pdf')), 'بطاقة المقاول: رفع برقم SUB'); await shot('14-subcontractor');
  await page.click('[data-tab="contracts"]'); await page.click('.ct-open'); ok(/^SUB-/.test(await attach('#ctDocs', 'عقد.pdf')), 'عقد المقاول: رفع برقم SUB');
  await page.goto(url + '/app/sites'); await page.waitForSelector('#sitesTable');
  for (const [p, t] of [['fuel-logs', '#flTable'], ['transfers', '#trTable'], ['leaves', '#lvTable'], ['warehouses?tab=moves', '#whMoves']]) { await page.goto(url + '/app/' + p); await page.waitForSelector(t); }
  ok(true, 'شاشات الوقود والنقل والإجازات والمخازن بتفتح');
  // تسوية مخزنية مربوطة بمشروع: مستندها بيظهر في مجلد المشروع
  eq((await api('POST', '/api/v1/warehouses/items', { name: 'أسمنت', unit: 'طن' })).status, 201, 'صنف'); eq((await api('POST', '/api/v1/warehouses/locations', { name: 'مخزن الموقع', code: 'ARC-1' })).status, 201, 'مخزن');
  await page.goto(url + '/app/warehouses?tab=adjustments'); await page.waitForSelector('#btnWhAddAdj'); await page.waitForLoadState('networkidle'); await page.click('#btnWhAddAdj'); await page.waitForSelector('#appModal [data-field="projectId"]', { state: 'attached' });
  await page.selectOption('#appModal [data-field="projectId"]', { label: 'برج النيل' }); await page.fill('#appModal [data-field="qty"]', '2'); await page.fill('#appModal [data-field="reason"]', 'محضر جرد'); await page.click('#whModalSave');
  await page.waitForSelector('#whAdjs .adj-project'); ok(/المشروع: برج النيل/.test(await text('#whAdjs')), 'المشروع ظاهر على التسوية');
  await page.click('#whAdjs .btn-doc-attach'); ok(/^SUP-/.test(await attach('.doc-attach-modal', 'محضر الجرد.pdf')), 'زرار 📎 في التسوية: رفع برقم تلقائي'); await shot('18-modal-attach');
  ok(await page.evaluate(() => { const m = document.querySelector('.doc-attach-modal .modal').getBoundingClientRect(), f = document.querySelector('.doc-attach-modal .modal-footer').getBoundingClientRect(); return Math.abs(m.bottom - f.bottom) <= 1; }), 'فوتر نافذة المرفقات ثابت'); await page.click('.doc-attach-close'); await page.waitForSelector('.doc-attach-modal', { state: 'detached' });
  await page.goto(url + '/app/archive/folder/project:p1'); await page.waitForSelector('#docTable tr[data-doc^="SUP-"]'); ok(/محضر الجرد/.test(await text('#docTable')), 'مستند التسوية في مجلد المشروع');

  console.log('[الصلاحية] تبويب المستندات القريبة من الانتهاء والمنتهية');
  const docs = (await api('GET', '/api/v1/documents?pageSize=200')).body.items, of = (p) => docs.find((d) => p(d));
  const dated = async (d, title, days) => eq((await api('PATCH', '/api/v1/documents/' + d.id, { title, expiryDate: dplus(days) })).status, 200, 'تاريخ ' + title);
  await dated(of((d) => d.prefix === 'CO'), 'البطاقة الضريبية', -3); await dated(of((d) => d.collection === 'subcontractor-contracts'), 'عقد الفواصل', 45); await dated(of((d) => d.collection === 'subcontractors'), 'سجل المقاول', 200);
  await page.goto(url + '/app/section/archive'); await page.waitForSelector('#arcViews [data-view="expiry"]'); ok(/\b3$/.test((await text('#arcViews [data-view="expiry"]')).trim()), 'العدد على التبويب', await text('#arcViews'));
  await page.click('#arcViews [data-view="expiry"]'); await page.waitForSelector('#arcExpiry tr[data-doc]');
  const stat = () => page.$$eval('.arc-stat b', (x) => x.map((b) => b.textContent).join()), expRows = () => page.$$eval('#arcExpiry tr[data-doc] .arc-open', (x) => x.map((b) => b.textContent.trim()).join());
  eq(await stat(), '1,1,2', 'الكروت: منتهية وخلال 30 وخلال 60 (بتشمل الـ30)'); eq(await expRows(), 'البطاقة الضريبية,رخصة الحفار,عقد الفواصل', 'الأقرب انتهاء الأول، والبعيد مش ظاهر');
  ok(!(await page.$('#sectionBoards')) && !/▼/.test(await text('#arcExpiry')), 'القسم مفتوح من غير طي'); await shot('15-expiry');
  await page.click('.arc-stat[data-state="later"]'); await page.waitForFunction(() => document.querySelectorAll('#arcExpiry tr[data-doc]').length === 2); ok(/state=later/.test(page.url()), 'فلتر المدة في الرابط');
  await page.click('.arc-stat[data-state="later"]'); await page.waitForFunction(() => document.querySelectorAll('#arcExpiry tr[data-doc]').length === 3);
  await page.click('#arcExpiry mb-select:has(#arcExpDept) .mbs-tr'); await page.click('#arcExpiry .mbs-opt:has-text("مقاولو الباطن")'); await page.waitForFunction(() => document.querySelectorAll('#arcExpiry tr[data-doc]').length === 1); eq(await stat(), '0,0,1', 'الكروت بتتبع القسم المختار');
  await page.click('#arcViews [data-view="sections"]'); await page.waitForSelector('#sectionBoards'); ok(true, 'الرجوع لأقسام الأرشيف');

  console.log('[التنبيهات] الجرس ومركز التنبيهات');
  await page.goto(url + '/app/alerts?rule=document'); await page.waitForSelector('#alTable tr[data-rule="document"]'); eq(await page.$$eval('#alTable tr[data-rule="document"]', (x) => x.map((r) => r.dataset.level).join()), 'danger,warn,warn', 'المنتهي أحمر والباقي تحذير');
  ok(/\d{1,2}\/\d{1,2}\/\d{4}/.test(await text('#alTable tr[data-rule="document"]')), 'التاريخ يوم/شهر/سنة'); await shot('16-alerts');
  await page.click('#bellBtn'); await page.click('.bell-panel a.bell-note:has-text("رخصة الحفار")'); await page.waitForSelector('#arcExpiry tr[data-doc]'); await page.waitForFunction(() => document.querySelectorAll('#arcExpiry tr[data-doc]').length === 1); eq(await expRows(), 'رخصة الحفار', 'الجرس بيفتح المستند نفسه في التبويب');
  // مستخدم المعدات بس: مايشوفش غير مستندات المعدات في التبويب والجرس
  eq((await api('POST', '/api/users', { username: 'arc_eq', password: 'Data#User#2026', name: 'مسؤول الحركة', role: 'custom', pages: [{ page: 'equipment', view: true, add: false, edit: false, delete: false }] })).status, 201, 'مستخدم المعدات');
  const cx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' }), q = await cx.newPage();
  await q.goto(url + '/app/login'); await q.fill('#username', 'arc_eq'); await q.fill('#password', 'Data#User#2026'); await q.click('#loginBtn'); await q.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 20000 });
  await q.goto(url + '/app/section/archive?view=expiry'); await q.waitForSelector('#arcExpiry tr[data-doc]'); eq(await q.$$eval('#arcExpiry tr[data-doc] .arc-open', (x) => x.map((b) => b.textContent.trim()).join()), 'رخصة الحفار', 'عزل الصلاحيات في التبويب'); await q.waitForFunction(() => document.querySelector('.arc-stat[data-state="30"] b')?.textContent !== '0'); eq(await q.$$eval('.arc-stat b', (x) => x.map((b) => b.textContent).join()), '0,1,1', 'وفي الأرقام');
  await q.waitForSelector('#bellBadge .nav-badge'); await q.click('#bellBtn'); await q.waitForSelector('.bell-panel a.bell-note'); const bell = await q.innerText('.bell-panel'); ok(/رخصة الحفار/.test(bell) && !/البطاقة الضريبية|عقد الفواصل/.test(bell), 'وفي الجرس', bell); await cx.close();

  console.log('[الشكل] عرض الموبايل');
  await page.setViewportSize({ width: 390, height: 800 });
  for (const p of ['section/archive', 'archive/company', 'archive/supply', 'archive/folder/company:tax-card', 'archive/trash', 'section/archive?view=expiry']) {
    await page.goto(url + '/app/' + p); await page.waitForSelector('#sectionBoards, #arcFolders, #docTable, #docTrashTable'); if (/view=expiry/.test(p)) await shot('17-expiry-mobile'); await page.waitForTimeout(300);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'من غير خروج برة الشاشة: ' + p);
  }
  await page.goto(url + '/app/archive/folder/company:tax-card'); await page.click('.btn-doc-view'); await page.waitForSelector('#attPreview img'); await shot('11-modal-mobile');
  ok(await page.evaluate(() => { const r = document.querySelector('#attPreview .modal-footer').getBoundingClientRect(); return r.bottom <= innerHeight && r.width <= innerWidth; }), 'فوتر المعاينة ظاهر على الموبايل');
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
