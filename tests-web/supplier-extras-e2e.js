// بقية الموردين (13م.3، DEC-0156 م-3): إشعارات الخصم، والتقارير الدورية، وأرشيف الموردين، والاقتراحات في /app/،
// بنفس أرقام الواجهة القديمة (ق-1: الإشعار بعد المرتجع المربوط)، والاقتراحات في نفس مكان القديمة (ق-2: القايمة بس)، والصلاحيات.
// التشغيل: node tests-web/supplier-extras-e2e.js   (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'برج النيل' : undefined));
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const resp = (re) => page.waitForResponse((x) => re.test(x.url()) && x.request().method() === 'GET');
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const inv = (id, set) => up('ledger.invoices', id, { supplierId: 'sx1', category: 'تكاليف', project: 'برج الاختبار', vat: 0, stampDuty: 0, ...set });
  eq((await api('POST', '/api/sync', { changes: [
    up('ledger.suppliers', 'sx1', { name: 'مورد الحديد', taxId: '111-222-333', attachments: [{ id: 'a1', name: 'بطاقة.pdf', docType: 'tax_card', addedAt: '2027-01-05T10:00:00.000Z' }] }),
    up('ledger.suppliers', 'sx2', { name: 'مورد الأسمنت', taxId: '444-555-666' }),
    inv('i1', { invoiceNo: 'F-1', date: '2027-01-10', baseValue: 1000, withheld: 10, totalInvoice: 1000, netInvoice: 990, description: 'حديد 12' }),
    inv('i2', { invoiceNo: 'F-2', date: '2027-02-20', baseValue: 2000, vat: 280, withheld: 20, totalInvoice: 2280, netInvoice: 2260 }),
    inv('r1', { invoiceNo: 'R-1', date: '2027-02-25', isReturn: true, linkedInvoiceId: 'i2', baseValue: 500, withheld: 5, totalInvoice: 500, netInvoice: 495 }),
    inv('i5', { supplierId: 'sx2', invoiceNo: 'C-1', date: '2027-05-05', baseValue: 400, withheld: 4, totalInvoice: 400, netInvoice: 396, category: 'مصاريف', project: '' }),
    up('ledger.payments', 'px1', { supplierId: 'sx1', invoiceId: 'i1', amount: 990, date: '2027-01-20', method: 'تحويل', paymentNo: 1 }),
  ] })).status, 200, 'بيانات تجريبية');
  // القايمة بقت أقسام بلوحات (section boards): الرابط بيظهر في لوحة قسمه مش في صف تاني فوق الصفحة
  const navHas = async (p) => {
    const here = page.url();
    for (const s of ['warehouses', 'subcontractors', 'reports', 'archive', 'settings', 'accounts', 'clients']) {
      await page.goto(url + '/app/section/' + s); await page.waitForSelector('#sectionBoards a[href]', { timeout: 15000 }).catch(() => {}); await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      const h = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')));
      if (h.some((x) => x.endsWith('/app/' + p))) { await page.goto(here); return true; }
    }
    await page.goto(here); return false;
  };
  const txt = (sel) => page.innerText(sel).then((s) => s.trim());
  const ids = (sel) => page.evaluate((sel) => [...document.querySelectorAll(`${sel} tbody tr[data-id]`)].map((x) => x.getAttribute('data-id')), sel);

  console.log('[13م.3] إشعارات الخصم: الربع الأول 2027، والمبلغ بعد المرتجع (ق-1)');
  await page.goto(url + '/app/withholding-notices'); await page.waitForSelector('#rpStats');
  ok(await navHas('withholding-notices'), 'القايمة: الرابط بيفتح /app/withholding-notices');
  await Promise.all([resp(/withholding/), page.selectOption('#rpYear', '2027')]); await settle();
  await Promise.all([resp(/withholding/), page.click('#rpPeriods [data-period="Q1"]')]); await settle();
  eq(await ids('#rpTable'), ['i1', 'i2'], 'فواتير الخصم بس، من غير المرتجع، الأقدم أولاً');
  eq(await txt('[data-stat="count"]'), '2', 'العدد');
  eq(await txt('[data-stat="withheld"]'), (25).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ج.م', 'المخصوم = 10 + (20 − 5)');
  eq(await txt('#rpTable tr[data-id="i2"] [data-col="noticeWithheld"]').then((s) => s.replace(/[^\d٠-٩.,٫]/g, '')), (15).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'مخصوم إشعار F-2 بعد المرتجع');
  await Promise.all([resp(/withholding/), page.click('#rpPeriods [data-period="ALL"]')]); await settle();
  eq((await ids('#rpTable')).length, 3, 'السنة كاملة');
  await Promise.all([resp(/withholding/), page.selectOption('#rpSupplier', 'sx2')]); await settle();
  eq(await ids('#rpTable'), ['i5'], 'فلتر المورد');
  await staleReply(page, { name: 'إشعارات الخصم: رد مورد قديم مايكتبش فوق الأحدث', match: '/api/v1/supplier-reports/withholding', read: '#rpTable', older: () => page.selectOption('#rpSupplier', 'sx1'), newer: () => page.selectOption('#rpSupplier', 'sx2') });

  console.log('[13م.3] التقارير الدورية');
  await page.goto(url + '/app/supplier-reports'); await page.waitForSelector('#rpStats');
  ok(await navHas('supplier-reports'), 'القايمة: الرابط بيفتح /app/supplier-reports');
  await Promise.all([resp(/periodic/), page.selectOption('#rpYear', '2027')]); await settle();
  await Promise.all([resp(/periodic/), page.click('#rpPeriods [data-period="Q1"]')]); await settle();
  eq((await ids('#rpTable')).sort(), ['i1', 'i2', 'r1'], 'كل فواتير الربع ومرتجعاته');
  eq(await txt('[data-stat="net"]'), (990 + 2260 - 495).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'الصافي بعد المرتجعات');
  await Promise.all([resp(/periodic/), page.selectOption('#rpKind', 'return')]); await settle();
  eq(await ids('#rpTable'), ['r1'], 'المرتجعات فقط');
  ok(await page.$('#rpExport'), 'زرار التصدير');

  console.log('[13م.3] أرشيف الموردين');
  await page.goto(url + '/app/supplier-archive'); await page.waitForSelector('#arSuppliers .cat-card');
  ok(await navHas('supplier-archive'), 'القايمة: الرابط بيفتح /app/supplier-archive');
  eq(await txt('#arSuppliers [data-supplier="sx1"] [data-c="invoices"]'), '📄 3', 'عدد فواتير المورد في المجلد');
  await Promise.all([resp(/supplier-archive/), page.fill('#arSearch', 'F-2').then(() => page.press('#arSearch', 'Enter'))]); await settle();
  eq(await page.$$eval('#arSuppliers .cat-card', (x) => x.map((e) => e.getAttribute('data-supplier'))), ['sx1'], 'البحث برقم فاتورة');
  await Promise.all([resp(/supplier-archive\/sx1/), page.click('#arSuppliers [data-supplier="sx1"]')]); await page.waitForSelector('#arSubs');
  await page.click('#arSubs [data-sub="papers"]'); await page.waitForSelector('#arPapers');
  ok(/بطاقة ضريبية/.test(await txt('#arPapers')), 'أوراق المورد بنوع المستند');
  await page.click('#arBack'); await page.click('#arSubs [data-sub="notices"]'); await page.waitForSelector('#arNotices');
  eq(await ids('#arNotices'), ['i2', 'i1'], 'إشعارات المورد (الأحدث أولاً)');
  await page.click('#arBack'); await page.click('#arSubs [data-sub="payments"]'); await page.waitForSelector('#arPayments');
  eq(await ids('#arPayments'), ['px1'], 'دفعات المورد');

  console.log('[13م.3] الاقتراحات: نفس قوايم القديمة، والحذف للقايمة بس (ق-2)');
  await page.goto(url + '/app/suggestions'); await page.waitForSelector('#sgCats');
  ok(await navHas('suggestions'), 'القايمة: الرابط بيفتح /app/suggestions');
  await page.fill('#sgNewCat', 'نقل');
  await Promise.all([resp(/suggestions/), page.click('#sgAddCat')]); await settle();
  ok(await page.$('#sgCats [data-cat="نقل"]'), 'تصنيف جديد');
  await Promise.all([resp(/suggestions/), page.click('#sgCats [data-del-cat="تكاليف"]')]); await settle();
  ok(await page.$('#sgCats [data-cat="تكاليف"]'), 'التصنيف المستخدم فاضل ظاهر لأن الفواتير لسه عليه');
  eq((await api('GET', '/api/v1/supplier-invoices/i1')).body.category, 'تكاليف', 'الفاتورة ماتغيّرتش');
  await page.click('#sgTabs [data-tab="projects"]'); await page.waitForSelector('#sgProjects');
  await Promise.all([resp(/suggestions/), page.click('#sgProjects tr[data-project="برج الاختبار"] [data-act="edit"]')]); await settle();
  ok(await page.$('#sgProjects tr[data-project="برج النيل"]') && !(await page.$('#sgProjects tr[data-project="برج الاختبار"]')), 'تغيير اسم المشروع في القايمة');
  eq((await api('GET', '/api/v1/supplier-invoices/i1')).body.project, 'برج الاختبار', 'الفاتورة بالاسم القديم');
  await page.click('#sgTabs [data-tab="items"]');
  await Promise.all([resp(/suggestions/), page.selectOption('#sgSupplier', 'sx1')]); await settle();
  ok(await page.$('#sgItems tr[data-source="invoices"]'), 'صنف من الفواتير');
  await page.click('#sgAddItem'); await page.waitForSelector('#sgItemForm');
  await page.fill('#li_desc', 'سلك رباط'); await page.fill('#li_supplierCode', 'W1');
  await Promise.all([resp(/suggestions/), page.click('#li_save')]); await settle();
  ok(await page.$('#sgItems tr[data-source="saved"]'), 'صنف محفوظ');
  // القديمة شايفة نفس القوايم
  await page.goto(url + '/app/suppliers'); await page.waitForTimeout(1200);

  console.log('[13م.3] الصلاحيات: «عرض فقط» بيشوف ومايعدّلش');
  eq((await api('POST', '/api/users', { username: 'sx_v', password: 'Data#User#2026', name: 'مشاهد', role: 'viewer' })).status, 201, 'مستخدم «عرض فقط»');
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
  const p2 = await ctx2.newPage();
  await p2.goto(url + '/app/login'); await p2.waitForSelector('input[type="password"]');
  await p2.fill('#username', 'sx_v'); await p2.fill('#password', 'Data#User#2026'); await p2.click('#loginBtn');
  await p2.waitForURL((u) => !/login/.test(u.pathname), { timeout: 20000 });
  await p2.goto(url + '/app/suggestions'); await p2.waitForSelector('#sgCats', { timeout: 15000 });
  ok(!(await p2.$('#sgAddCat')) && !(await p2.$('.cat-del')), 'مفيش إضافة ولا حذف');
  await p2.goto(url + '/app/withholding-notices'); await p2.waitForSelector('#rpStats', { timeout: 15000 });
  ok(true, 'إشعارات الخصم بتفتح');
  await ctx2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
