// الشاشتين المجمّعتين: «الذمم والمدفوعات (لنا وعلينا)» و«الخزائن والبنوك والشيكات» بتبويباتهم، والروابط القديمة، والصلاحيات. بيانات تجريبية بس.
// التشغيل: node tests-web/accounts-hubs-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary, staleReply } = require(path.join(__dirname, 'lib/lib'));
const PW = 'Data#User#2026', DAY = new Date().toISOString().slice(0, 10); // تاريخ النهارده: المستند اللي تاريخه جاي مابيظهرش في الذمم

(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }], workers: [{ id: 'w1', name: 'عامل تجريبي', active: true, dailyWage: 200 }],
    clients: { customers: [{ id: 'cu1', name: 'عميل تجريبي' }] }, ledger: { suppliers: [{ id: 's1', name: 'مورد تجريبي' }], invoices: [{ id: 'i1', supplierId: 's1', invoiceNo: 'F-1', date: DAY, netInvoice: 900, totalInvoice: 900 }] } };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const api = (m, u, body, p = page) => p.evaluate(async ([m, u, body]) => {
    const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + window.__adminToken, 'x-e2e': '1', 'Idempotency-Key': 'hubs-' + Math.random().toString(36).slice(2) + Date.now() }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch (e) { /* */ } return { status: r.status, body: j };
  }, [m, u, body || null]);
  const at = (p) => { const u = new URL(p.url()); return [u.pathname.replace(/^\/app/, ''), Object.fromEntries(u.searchParams)]; };
  const texts = (sel, p = page) => p.$$eval(sel, (x) => x.map((e) => e.textContent.trim().replace(/\s+/g, ' ')));
  const has = (sel, text, p = page) => p.waitForFunction(([s, t]) => (document.querySelector(s)?.textContent || '').includes(t), [sel, text], { timeout: 15000 });
  const shot = async (name) => { if (!process.env.OUT) return; await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.OUT, name + '.png'), fullPage: true }); };
  try {
    for (const u of ['accounts/load-template', 'expense-items/sync', 'cost-centers/sync-projects']) ok((await api('POST', '/api/v1/gl/' + u)).status < 300, 'تجهيز ' + u);
    await api('POST', '/api/v1/gl/fiscal-years', { year: Number(DAY.slice(0, 4)) });
    const acc = (await api('GET', '/api/v1/gl/accounts')).body.rows, id = (c) => acc.find((a) => a.code === c).id;
    const tr = async (code, name, kind, account) => { const r = await api('POST', '/api/v1/gl/treasuries', { code, name, kind, accountId: id(account) }); eq(r.status, 201, name); return r.body.id; };
    const cash = await tr('C1', 'الخزنة الرئيسية', 'cash', '1211'), bank = await tr('B1', 'البنك التجريبي', 'bank', '1213');
    // الأرصدة بتيجي من القيود المرحّلة
    const collect = async (method, amount, refNo) => eq((await api('POST', '/api/v1/client-collections', { customerId: 'cu1', collectionDate: DAY, amount, method, refNo, ...(method === 'شيك' ? {} : { treasuryId: method === 'نقدي' ? cash : bank }) })).status, 201, 'تحصيل ' + method);
    await collect('نقدي', '5000', 'R-1'); await collect('تحويل بنكي', '3000', 'R-2'); await collect('شيك', '700', 'CH-7');
    const pay = await api('POST', '/api/v1/supplier-payments', { supplierId: 's1', date: DAY, direction: 'pay', method: 'تحويل بنكي', transferRef: 'TR-9', amount: '250.5', treasuryId: bank, allocations: [{ invoiceId: 'i1', amount: '250.5' }] });
    eq([pay.status, pay.body?.message], [201, undefined], 'دفعة مورد بتحويل');
    const tv = await api('POST', '/api/v1/gl/vouchers', { type: 'TV', date: DAY, treasuryId: cash, toTreasuryId: bank, amount: '1200', description: 'توريد نقدية للبنك' });
    eq(tv.status, 201, 'تحويل داخلي');

    console.log('[سبب الفرق] كروت المحاسبة من القيود و«الذمم» من المستندات: كل سبب بمبلغه تحت كارته');
    await page.goto(url + '/app/section/accounts'); await page.waitForSelector('#ahWhyTable tr[data-key="documents"]');
    const why = async (key) => (await texts(`#ahWhyTable tr[data-key="${key}"] td`)).slice(1).map((t) => t.replace(/[^\d.,—-]|\.(?!\d)/g, ''));
    // العميل دافع 8,700 من غير مستخلص: رصيده دائن على حساب العملاء، و«الذمم» بتعرضه في «علينا»
    eq([await why('ledger'), await why('documents'), await why('offset'), await why('total')], [['7,749.50', '-8,700', '-250.50', '0'], ['—', '—', '900', '-900'], ['—', '8,700', '8,700', '—'], ['7,749.50', '0', '9,349.50', '-900']], 'الكارت + الأسباب = «الذمم والمدفوعات»');
    eq(await page.$$eval('#ahWhyTable tbody tr', (x) => x.map((r) => r.dataset.key)), ['ledger', 'documents', 'offset'], 'الأسباب اللي ليها مبلغ بس');
    const standing = (await api('GET', '/api/v1/gl/open-items/standing?month=last')).body; eq([Number(standing.receivable.total), Number(standing.payable.total)], [0, 9349.5], 'نفس إجمالي الشاشة');
    ok((await page.innerText('#ahWhyTable tr[data-key="documents"]')).includes('فاتورة مورد: 1'), 'نوع المستند وعدده مكتوب'); await shot('accounts-why');
    await page.click('#ahWhyTable tr[data-key="documents"] a'); await page.waitForSelector('#glSkippedDocs li[data-doc="supplier-invoice"]'); ok(true, 'رابط السبب بيفتح أداة المستندات المتخطّاة'); await shot('templates');

    console.log('[الذمم والمدفوعات] تبويبات مفتوحة والتبويب في الرابط');
    await page.goto(url + '/app/section/accounts'); await page.click('[data-board="parties"] h3 a'); await page.waitForSelector('#partiesHub #oiTable .oi-pay');
    eq([(await page.innerText('#partiesHub h2')).replace(/^\S+\s/, ''), await page.title()], ['الذمم والمدفوعات (لنا وعلينا)', 'الذمم والمدفوعات (لنا وعلينا)'], 'الاسم واحد في الشاشة والتبويب');
    eq(await texts('#partiesHub .tk-tabs [role="tab"]'), ['علينا', 'لنا', 'سجل المدفوعات والمقبوضات'], '3 تبويبات بس');
    ok((await page.textContent('#oiTable')).includes('649.50'), 'باقي فاتورة المورد في «علينا»'); await shot('parties-payable');
    await page.click('#oiIn'); await page.waitForURL(/tab=receivable/); await page.waitForSelector('#oiIn[aria-selected="true"]'); ok(true, 'تبويب «لنا»'); await shot('parties-receivable');
    await page.reload(); await page.waitForSelector('#oiIn[aria-selected="true"]'); ok(true, 'التحديث بيفضل على نفس التبويب');

    console.log('[السجل] كل اللي دخل وخرج، بفلاتره ومستنده الأصلي');
    await page.click('#oiLog'); await page.waitForSelector('#plTable tbody tr[data-src]');
    const server = (await api('GET', '/api/v1/gl/payments-log')).body;
    eq([await page.innerText('#plIn'), await page.innerText('#plOut'), (await page.innerText('#plNet')).replace(/[\u2066-\u2069]/g, ''), await page.innerText('#plCount')], ['8,700.00', '250.50', '8,449.50', '4'], 'الإجماليات (التحويل الداخلي مش مدفوعات ولا مقبوضات)');
    eq(server.count, 4, 'نفس عدد السيرفر'); ok((await page.innerText('#plPendIn')).includes('700.00'), 'الشيك اللي لسه ما اتحصّلش ظاهر لوحده'); await shot('parties-log');
    await staleReply(page, { name: 'السجل: رد فلتر قديم مايكتبش فوق الأحدث', match: '/api/v1/gl/payments-log', read: '#plTable', older: () => page.selectOption('#plDir', 'out'), newer: () => page.selectOption('#plDir', 'in') });
    eq(await page.locator('#plTable tbody tr[data-src]').count(), 3, 'المقبوضات بس');
    await page.selectOption('#plDir', ''); await page.selectOption('#plMethod', 'تحويل بنكي'); await page.waitForFunction(() => document.querySelectorAll('#plTable tbody tr[data-src]').length === 2);
    await page.fill('#plQ', 'مورد'); await page.waitForFunction(() => document.querySelectorAll('#plTable tbody tr[data-src]').length === 1); ok((await page.innerText('#plTable tbody')).includes('البنك التجريبي'), 'خزنة الدفعة ظاهرة');
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#partiesHeader .pt-xlsx')]); ok(/\.xlsx$/.test(file.suggestedFilename()), 'تصدير السجل'); await file.delete();
    await page.click('#plTable tbody .pl-view'); await page.waitForSelector('#pvModal'); eq([await page.innerText('#pvAmount'), await texts('#pvDocs tbody td')], ['250.50 ج.م', ['فاتورة F-1', '250.50']], '«عرض» بيفتح ورقة الدفعة في مكانها'); await page.click('#pvDocs a'); await page.waitForURL(/\/supplier-invoices\?open=i1/); await page.waitForSelector('.modal-overlay'); ok(true, 'والفاتورة بتتفتح منها');

    console.log('[+ سند صرف] نافذة واحدة لكل الأطراف (الدفع نفسه في pay-window-e2e)');
    await page.goto(url + '/app/receivables'); await page.click('#btnNewPay'); await page.waitForSelector('#pwModal');
    eq(await page.$$eval('#pwKind option', (x) => x.map((o) => o.value)), ['', 'supplier', 'subcontractor', 'employee', 'worker', 'supervisor', 'driver', 'equipment', 'asset', 'expense'], 'كل أنواع الأطراف'); await shot('pay-window');
    await page.click('#pwModal .modal-close'); await page.waitForSelector('#pwModal', { state: 'detached' });
    await page.goto(url + '/app/receivables?pay=1&tab=receivable'); await page.waitForSelector('#pwModal'); await page.click('#pwModal .modal-close'); await page.waitForFunction(() => !location.search.includes('pay=')); eq(at(page), ['/receivables', { tab: 'receivable' }], 'القفل بيشيل الطلب من الرابط');
    await page.click('#btnNewReceipt'); await page.waitForSelector('#cwModal'); eq(await page.$$eval('#cwKind option', (x) => x.map((o) => o.value)), ['client', 'supplier', 'subcontractor', 'employee', 'worker', 'supervisor', 'driver', 'equipment'], 'سند القبض: عميل، واسترداد من مورد أو مقاول أو شخص'); await page.click('#cwModal .modal-close');

    console.log('[الخزائن والبنوك والشيكات] 3 تبويبات وأزرار كل تبويب');
    await page.goto(url + '/app/section/accounts'); await page.click('[data-board="banks"] h3 a'); await page.waitForSelector('#banksHub #glTrTable tbody tr[data-code]');
    eq([(await page.innerText('#banksHub h2')).replace(/^\S+\s/, ''), await page.title()], ['الخزائن والبنوك والشيكات', 'الخزائن والبنوك والشيكات'], 'الاسم واحد');
    eq(await texts('#banksHub [role="tab"]'), ['الأرصدة والتحويلات الداخلية', 'حافظة الشيكات', 'المطابقة البنكية'], 'التبويبات');
    await has('#glMoves', '1,200.00'); const move = await page.innerText('#glMoves tbody tr'); ok(move.includes('الخزنة الرئيسية') && move.includes('البنك التجريبي'), 'التحويل الداخلي من وإلى', move); await shot('banks-balances');
    await page.click('#btnAddTreasury'); await page.waitForSelector('.modal-overlay'); await page.click('.modal-overlay .modal-close');
    await page.click('#banksTab-cheques'); await page.waitForSelector('#chqPending-in .chq-pick'); ok(await page.isVisible('#banksHeader #chqAddIn') && !(await page.$('#btnAddTreasury')), 'أزرار الشيكات في الهيدر'); await shot('banks-cheques');
    await page.click('#banksTab-bankrec'); await page.selectOption('#brBank', bank); await page.fill('#brStmt', '100'); await has('#brVerdict', 'فيه فرق'); ok((await page.innerText('#brIn')).includes('700.00'), 'الشيك المعلّق في المطابقة'); await shot('banks-rec');

    console.log('[الروابط القديمة] كلها بتفتح مكانها الجديد');
    const TO = [
      ['accounting/cheques?focus=x1', '/accounting/treasury', { focus: 'x1', tab: 'cheques' }], ['accounting/bank-rec', '/accounting/treasury', { tab: 'bankrec' }],
      ['accounting/transfers', '/receivables', { tab: 'log', method: 'تحويل بنكي' }], ['accounting/pay?method=شيك', '/receivables', { method: 'شيك', pay: '1' }],
      ['hub/banks', '/accounting/treasury', {}], ['hub/revenue', '/revenue', {}], ['hub/payments', '/receivables', {}], ['hub/ledger', '/accounting/reports', {}],
    ];
    for (const [from, to, q] of TO) {
      await page.goto(url + '/app/' + from); await page.waitForFunction((t) => location.pathname === '/app' + t, to, { timeout: 15000 }).catch(() => undefined);
      eq(at(page), [to, q], 'من ' + from);
      if (from === 'accounting/transfers') { await page.waitForSelector('#plTable tbody tr[data-src]'); eq([await page.inputValue('#plMethod'), await page.locator('#plTable tbody tr[data-src]').count()], ['تحويل بنكي', 2], 'التحويلات البنكية بس'); }
      if (from.startsWith('accounting/pay')) { await page.waitForSelector('#pwModal'); await page.selectOption('#pwKind', 'supplier'); await page.waitForSelector('#pwParty:not([disabled])'); eq(await page.inputValue('#pwMethod'), 'شيك', 'طريقة الدفع من الرابط'); }
    }

    console.log('[الصلاحيات] كل مستخدم بيشوف التبويبات والأزرار بتاعته بس');
    const open = async (username, pages) => {
      const u = await api('POST', '/api/users', { username, password: PW, name: username, role: 'custom', pages: pages.map((p) => ({ page: p, view: true, add: false, edit: false, delete: false })) });
      eq([u.status, u.body?.message], [201, undefined], 'مستخدم ' + username);
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG' });
      ok((await ctx.request.post(url + '/api/auth/login', { data: { username, password: PW } })).ok(), 'دخول ' + username);
      const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(`${username}: ${e.message}`)); return { ctx, p };
    };
    const sup = await open('hub_supplier', ['ledger.payments']);
    await sup.p.goto(url + '/app/receivables'); await sup.p.waitForSelector('#oiTable');
    eq([await texts('#partiesHub [role="tab"]', sup.p), await texts('#oiTypes button', sup.p)], [['علينا', 'لنا', 'سجل المدفوعات والمقبوضات'], []], 'مدفوعات الموردين: الموردين بس (و«لنا» = الدفعات المقدمة ليهم)');
    eq([await sup.p.locator('#btnNewPay').count(), await sup.p.locator('#btnNewReceipt').count()], [0, 0], 'عرض بس: من غير أزرار سندات');
    await sup.p.click('#oiLog'); await sup.p.waitForSelector('#plTable tbody tr[data-src]'); eq(await sup.p.$$eval('#plTable tbody tr', (x) => x.map((r) => r.dataset.src)), ['supplier-payment'], 'السجل: دفعات الموردين بس');
    await sup.p.goto(url + '/app/hub/banks'); await sup.p.waitForSelector('#partiesHub'); eq(at(sup.p)[0], '/receivables', 'لوحة البنوك القديمة بتفتح أول شاشة مسموحة');
    await sup.p.goto(url + '/app/section/accounts'); await sup.p.waitForSelector('[data-board="parties"]'); eq([await texts('#sectionBoards [data-board] h3', sup.p), await texts('[data-board="parties"] .hrh-chip', sup.p)], [['الذمم والمدفوعات (لنا وعلينا)'], ['علينا', 'لنا', 'سجل المدفوعات والمقبوضات']], 'كارت ووسوم على قد الصلاحية');
    await sup.ctx.close();
    const cashier = await open('hub_treasury', ['gl.treasury']);
    await cashier.p.goto(url + '/app/accounting/cheques'); await cashier.p.waitForSelector('#chqPending-in'); eq(at(cashier.p), ['/accounting/treasury', { tab: 'cheques' }], 'رابط الشيكات القديم لأمين الخزنة');
    await cashier.p.click('#banksTab-balances'); await cashier.p.waitForSelector('#glMoves tbody tr[data-id]'); eq([await cashier.p.locator('.btn-voucher-tv').count(), await cashier.p.locator('#glMoves a').count(), await cashier.p.locator('#glError').count()], [0, 0, 0], 'عرض بس: من غير سندات ولا فتح قيد ولا رسالة خطأ');
    await cashier.p.goto(url + '/app/receivables'); await cashier.p.waitForSelector('#plTable tbody tr[data-src]'); eq(await texts('#partiesHub [role="tab"]', cashier.p), ['سجل المدفوعات والمقبوضات'], 'أمين الخزنة: السجل بس');
    await cashier.ctx.close();
    const none = await open('hub_none', ['projects']);
    await none.p.goto(url + '/app/hub/ledger'); await none.p.waitForURL(/\/section\/accounts|\/forbidden/); ok(!(await none.p.$('#glTb')), 'من غير صلاحية: مفيش دفتر');
    await none.p.goto(url + '/app/accounting/transfers'); await none.p.waitForURL(/\/forbidden/); ok(true, 'من غير صلاحية: السجل مقفول');
    await none.ctx.close();
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
