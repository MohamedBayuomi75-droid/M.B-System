// توحيد الواجهة (2026-12-27): قايمة منسدلة واحدة، ونوافذ أزرارها ثابتة، وجداول عريضة بسكرول واحد، وأرقام بخانتين وتواريخ يوم/شهر/سنة، وملف المورد.
// التشغيل: node tests-web/ui-unified-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات صناعية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));

(async () => {
  const X = { extraFields: [], attachments: [] };
  const seed = { users: [baseUser], schemaVersion: 9,
    equipment: range(30, (i) => ({ ...X, id: 'q' + i, code: 'EQ-' + String(i + 1).padStart(3, '0'), name: 'لودر تجريبي ' + i, typeLabel: 'لودر', type: 'other', status: 'working', ownership: 'owned', plate: 'ط ر ق 12' + i, project: 'مشروع تجريبي ' + i, licenseExpiry: '2099-01-01', notes: '' })) };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  await page.setViewportSize({ width: 1280, height: 760 });
  const settle = (ms = 400) => page.waitForTimeout(ms);
  const tok = await page.evaluate(() => WebSession.token());
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 14) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [m, u, body || null, tok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  eq((await api('POST', '/api/sync', { changes: [
    up('ledger.suppliers', 'su1', { name: 'مورد تجريبي', taxId: '123456789', phone: '0100', openingBalance: 0, ...X }), up('ledger.suppliers', 'su2', { name: 'مورد تاني', openingBalance: 0, ...X }),
    ...range(24, (i) => up('ledger.invoices', 'i' + i, { supplierId: 'su1', invoiceNo: 'INV-2027-' + (1000 + i), date: '2027-01-05', dueDate: '2027-03-01', category: 'تكاليف', project: 'مشروع تجريبي', description: 'حديد تسليح', baseValue: 1000, vat: 140, stampDuty: 0, withheld: i === 0 ? 10 : 0, totalInvoice: 1140, netInvoice: i === 0 ? 1130 : 1140, attachments: [] })),
    up('ledger.invoices', 'r1', { supplierId: 'su1', invoiceNo: 'RET-1', date: '2027-01-08', isReturn: true, baseValue: 100, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 100, netInvoice: 100, attachments: [] }),
    up('ledger.payments', 'p1', { supplierId: 'su1', amount: 5000.5, date: '2027-01-20', method: 'تحويل', paymentNo: 1, direction: 'pay', attachments: [] }),
    up('clients.customers', 'cu1', { name: 'عميل تجريبي', code: 'CUS-1' }),
  ] })).status, 200, 'بيانات صناعية');
  eq((await api('POST', '/api/v1/client-surveys', { customerId: 'cu1', workType: 'خرسانة', location: '', items: [] })).status, 201, 'حصر تجريبي');
  const box = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), c = getComputedStyle(e); return { t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width, h: Math.round(r.height), rad: c.borderTopLeftRadius }; }, sel);
  const pageWide = () => page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);

  console.log('[النوافذ] الهيدر فوق، والأزرار ظاهرة، والصفحة مقفولة، والتمرير في الجسم بس');
  for (const [name, route, btn] of [['مورد جديد', 'suppliers', '#supNew'], ['فاتورة', 'supplier-invoices', '#openAddInvoiceModalBtnGlobal'], ['سند صرف', 'receivables', '#btnNewPay'], ['سند قبض', 'receivables', '#btnNewReceipt'], ['مقايسة', 'client-boqs', '#btnNewBoq'], ['مستخلص', 'client-certificates', '#btnNewCert']]) {
    await page.goto(`${url}/app/${route}`); await page.locator(btn).waitFor({ timeout: 20000 }); await page.waitForFunction((b) => !document.querySelector(b).disabled, btn); await page.waitForLoadState('networkidle'); await page.click(btn); await page.waitForSelector('.modal-footer .btn-primary'); await settle();
    const m = await box('.modal-overlay .modal'), h = await box('.modal .modal-header'), f = await box('.modal .modal-footer');
    ok(m.t >= 0 && m.b <= 760 && Math.round(m.h) <= 684 + 1, `${name}: النافذة جوه الشاشة (90%)`);
    ok(h.t >= m.t && f.b <= m.b + 1 && f.h > 30, `${name}: العنوان فوق وأزرار الحفظ ظاهرة تحت`);
    eq(await page.evaluate(() => [getComputedStyle(document.documentElement).overflowY, getComputedStyle(document.querySelector('.modal .modal-body')).overflowY]), ['hidden', 'auto'], `${name}: الصفحة واقفة والجسم بس بيتحرك`);
    const x = await box('.modal .modal-close'); ok(x.l < (m.l + m.r) / 2, `${name}: زر الإغلاق على الشمال`);
    const odd = await page.evaluate(() => [...document.querySelectorAll('.modal .modal-body :is(input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]), .mbx > button, .mbs-tr)')].filter((e) => e.offsetWidth > 2 && !e.closest('td, .inv-lines, .pay-inv-row')).filter((e) => Math.abs(e.offsetHeight - 46) > 1 || getComputedStyle(e).borderTopLeftRadius !== '14px').map((e) => e.id || e.className));
    eq(odd, [], `${name}: كل الخانات 46px و14px`);
  }

  console.log('[القوايم المنسدلة] شكل واحد ومابتتقصّش');
  await page.goto(`${url}/app/client-boqs`); await page.waitForFunction(() => { const b = document.querySelector('#btnNewBoq'); return b && !b.disabled; }, null, { timeout: 20000 }); await page.click('#btnNewBoq'); await page.waitForSelector('#bqfCust', { state: 'attached' }); await settle();
  await page.selectOption('#bqfCust', 'cu1'); await settle(700);
  const multi = page.locator('mb-select:has(#bqfSurveys) .mbs-tr'); await multi.click(); await page.waitForSelector('.mbs-pnl .mbs-opt');
  const p = await box('.mbs-pnl'); ok(p.t >= 0 && p.b <= 760 && p.l >= 0 && p.r <= 1280, 'القايمة كلها ظاهرة جوه الشاشة');
  ok(await page.evaluate(() => { const e = document.querySelector('.mbs-pnl .mbs-opt'), r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), 'فوق كل العناصر (مش مستخبية ورا الفوتر)');
  await page.click('.mbs-pnl .mbs-opt'); await page.waitForSelector('mb-select:has(#bqfSurveys) .mbs-chip', { timeout: 5000 }).catch(() => {}); ok(await page.locator('.mbs-pnl .mbs-box.on').count() === 1 && await page.locator('mb-select:has(#bqfSurveys) .mbs-chip').count() === 1, 'اختيار متعدد بمربعات ووسوم');
  await page.keyboard.press('Escape'); await page.waitForSelector('.mbs-pnl', { state: 'detached', timeout: 3000 }).catch(() => {}); eq(await page.locator('.mbs-pnl').count(), 0, 'Esc بيقفل القايمة'); ok(await page.isVisible('#bqModal'), 'والنافذة فضلت مفتوحة');

  console.log('[فواتير الموردين] صفين فلاتر، وجدول عريض برأس وعمود ثابتين');
  await page.goto(`${url}/app/supplier-invoices`); await page.waitForSelector('#invTable tbody tr[data-viewinv]', { timeout: 20000 }); await settle(600);
  eq(await page.locator('#invAdvToggle').count(), 0, 'مفيش «فلاتر إضافية»');
  eq(await page.evaluate(() => new Set([...document.querySelectorAll('#invFilters > *')].filter((e) => e.offsetWidth).map((e) => Math.round(e.getBoundingClientRect().bottom))).size), 2, 'الفلاتر في صفين متساويين');
  eq(await pageWide(), 0, 'الصفحة مابتمتدش أفقي');
  ok(await page.evaluate(() => document.querySelector('#invTable').closest('.table-wrap').classList.contains('tw-wide')), 'الجدول العريض بيتحرك جوه إطاره');
  const col = () => page.evaluate(() => Math.round(document.querySelector('#invTable tbody tr td').getBoundingClientRect().right));
  const before = await col(); await page.evaluate(() => { document.querySelector('#invTable').closest('.table-wrap').scrollLeft = -500; }); await settle(200);
  eq(await col(), before, 'رقم الفاتورة ثابت وقت التمرير الأفقي');
  await page.evaluate(() => window.scrollTo(0, document.querySelector('#invTable').getBoundingClientRect().top + window.scrollY + 300)); await settle(300);
  const head = await box('.tw-head:not([hidden]) table'); ok(head && Math.abs(head.t) < 2, 'رأس الجدول ثابت فوق');
  ok(/1,140\.00/.test(await page.innerText('#invTable')) && !/[٠-٩]|\d\.\d{3,}/.test(await page.innerText('.shell-body')), 'المبالغ بخانتين وأرقام إنجليزية');
  ok(/5\/1\/2027/.test(await page.innerText('#invTable')), 'التاريخ يوم/شهر/سنة');

  console.log('[المعدات] نفس السلوك');
  await page.goto(`${url}/app/equipment`); await page.locator('#eqBoards .board-card').first().click({ timeout: 20000 }); await page.waitForSelector('.table-wrap table tbody tr[data-id]'); await settle(600);
  eq(await pageWide(), 0, 'الصفحة مابتمتدش أفقي');
  eq(await page.evaluate(() => new Set([...document.querySelectorAll('.sc-card')].map((c) => { const s = getComputedStyle(c); return [s.borderInlineStartWidth, s.borderInlineEndWidth, s.borderTopLeftRadius].join(); })).size), 1, 'كروت الإحصائيات بإطار واحد');

  console.log('[ملف المورد] كروت وبطاقة للقراءة وتعديل في النافذة');
  await page.goto(`${url}/app/suppliers`); await page.click('#supList [data-id="su1"]', { timeout: 20000 }); await page.waitForFunction(() => /\d/.test(document.querySelector('#supCntPay')?.textContent || ''));
  const t = (s) => page.innerText(s);
  eq([await t('#supCntInv'), await t('#supCntRet'), await t('#supCntPay'), await t('#supCntNotice')], ['24', '1', '1', '1'], 'أعداد الفواتير والمرتجعات والدفعات والإشعارات');
  eq([await t('#supSumInv'), await t('#supSumPay')], ['27,350.00', '5,000.50'], 'إجمالي الفواتير والدفعات بخانتين');
  eq(await page.locator('#supCard input:not([type=file]), #supCard textarea').count(), 0, 'الملف للقراءة بس');
  await page.click('#supEdit'); await page.waitForSelector('#supEditForm'); await page.fill('#supEditForm [data-field="address"]', 'شارع تجريبي'); await page.click('#supSave'); await page.waitForSelector('#supEditForm', { state: 'detached' });
  eq(await t('#supCard [data-show="address"] b'), 'شارع تجريبي', 'التعديل ظهر في البطاقة');

  console.log('[إشعارات الخصم] الكروت بتعرض أصفار من غير نتائج');
  await page.goto(`${url}/app/withholding-notices`); await page.waitForSelector('#rpStats', { timeout: 20000 }); await page.fill('#rpSearch', 'مفيش-حاجة'); await page.press('#rpSearch', 'Enter');
  await page.waitForFunction(() => document.querySelector('#rpStats [data-stat="count"]')?.textContent.trim() === '0', null, { timeout: 10000 });
  eq([(await t('#rpStats [data-stat="base"]')).trim(), (await t('#rpStats [data-stat="withheld"]')).trim()], ['0.00 ج.م', '0.00 ج.م'], 'أصفار واضحة');
  ok(await page.evaluate(() => { const h = document.querySelector('.page h2.page-title').parentElement.parentElement; return h.contains(document.querySelector('#rpExport')) && h.contains(document.querySelector('#rpPrint')); }), 'التصدير والطباعة جوه الهيدر');

  console.log('[كروت الأرقام] كل صف مليان لآخره، والصفوف متقاربة في العدد');
  const strips = () => page.evaluate(() => [...document.querySelectorAll('[data-cards]')].filter((c) => c.offsetWidth).map((c) => {
    const s = getComputedStyle(c), b = c.getBoundingClientRect(), left = b.left + parseFloat(s.paddingLeft), right = b.right - parseFloat(s.paddingRight), by = {};
    for (const k of c.children) { const r = k.getBoundingClientRect(); if (r.width) (by[Math.round(r.top)] ||= []).push(r); }
    const rows = Object.values(by), count = rows.map((x) => x.length);
    return { name: c.id || c.children.length + ' كروت', rows: count.join('+'), uneven: Math.max(...count) - Math.min(...count) > 1, empty: Math.round(Math.max(...rows.map((x) => Math.min(...x.map((r) => r.left)) - left + right - Math.max(...x.map((r) => r.right))))),
      // عرض النص نفسه مش scrollWidth: الرقم بيخرج من ناحية الشمال والمتصفح مابيحسبهوش
      out: [...c.children].flatMap((card) => { const n = card.querySelector('.num, .sc-num, :scope > b'); if (!n) return []; const t = document.createRange(); t.selectNodeContents(n); const x = t.getBoundingClientRect(), k = card.getBoundingClientRect(), p = parseFloat(getComputedStyle(card).paddingLeft); return x.width && (x.left < k.left + p - 1 || x.right > k.right - p + 1 || parseFloat(getComputedStyle(n).fontSize) < 13) ? [`${n.textContent.trim()} ${getComputedStyle(n).fontSize}`] : []; }) };
  }));
  const WIDTHS = [1366, 1150, 1024, 900, 768, 640, 390], wrong = [], look = {};
  const check = async (where) => { for (const w of WIDTHS) { await page.setViewportSize({ width: w, height: 760 }); await settle(80); for (const x of await strips()) { if (x.empty > 1 || x.uneven || x.out.length) wrong.push(`${where} ${w}: ${x.name} ${x.rows} فراغ ${x.empty} ${x.out[0] ?? ''}`); if (w === 1366) look[x.name] = x.rows; } } await page.setViewportSize({ width: 1366, height: 760 }); };
  for (const [route, sel] of [['projects', '#projStats'], ['workers', '#wkCards'], ['customers', '#cusStats'], ['suppliers', '#supList [data-id="su1"]']]) {
    await page.goto(`${url}/app/${route}`); await page.waitForSelector(sel, { timeout: 20000 }); if (route === 'suppliers') { await page.click(sel); await page.waitForSelector('#supCards[data-cards]'); } await settle(); await check(route);
  }
  eq([look.projStats, look.wkCards, look.cusStats, look.supCards], ['5', '4+3', '3+3', '4+3'], 'المشاريع في صف واحد، والعمال وملف المورد 4+3، والعملاء 3+3');
  // نفس القاعدة على أي عدد كروت من 1 لـ 12 وأي مبلغ لحد المليارات، جوه الصفحة وجوه نافذة
  await page.evaluate(() => { const sums = ['7', '1,250,000.00 ج.م', '12,500,000.00 ج.م', '125,000,000.00', '1,250,000,000.00 ج.م'], strip = (n) => `<div class="stats-row">${Array.from({ length: n }, (_, i) => `<div class="stat-card"><div class="num">${sums[(n + i) % 5]}</div><div class="lbl">بند ${n}-${i}</div></div>`).join('')}</div>`, all = Array.from({ length: 12 }, (_, i) => strip(i + 1)).join('');
    const p = document.querySelector('.shell-body'), a = document.createElement('div'); a.innerHTML = all + `<div class="modal" style="position:static">${all}</div>`; p.append(a); });
  await settle(); await check('أي عدد');
  eq(wrong, [], 'مفيش فراغ في آخر أي صف، ولا رقم خارج من كارته ولا أصغر من 13px، على 7 مقاسات');

  console.log('[متصفح إنجليزي] نفس شكل التاريخ والأرقام');
  const b2 = await browser.browserType().launch({ args: ['--no-sandbox', '--lang=en-US'] }), c2 = await b2.newContext({ viewport: { width: 1280, height: 760 }, locale: 'en-US', storageState: await page.context().storageState() }), en = await c2.newPage();
  await en.goto(`${url}/app/client-certificates`); await en.waitForFunction(() => { const b = document.querySelector('#btnNewCert'); return b && !b.disabled; }, null, { timeout: 20000 }); await en.click('#btnNewCert'); await en.waitForSelector('.modal input[type=date].gx-date');
  eq(await en.evaluate(() => { const e = document.querySelector('.modal input[type=date].gx-date'); return [getComputedStyle(e, '::before').right, /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(e.dataset.text)]; }), ['12px', true], 'التاريخ يوم/شهر/سنة على اليمين');
  await b2.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
