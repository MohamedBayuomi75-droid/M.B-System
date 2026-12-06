// 12.6 (د-3): مقاس الموبايل للشاشات الأساسية — Chromium بعرض 1300 (ديسكتوب) و390 (موبايل). لكل شاشة: مفيش سحب بالعرض للصفحة كلها
// (أي عنصر طالع برا الشاشة لازم يكون جوه حاوية بتسكرول لوحدها، زي الجداول)، وزرار الإضافة ظاهر وجوه الشاشة، والفورم/النافذة بتاعته
// جوه الشاشة وزرار الحفظ يتوصله، ومفيش أخطاء JS. التشغيل: node tests-web/mobile-e2e.js (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL).
// بيانات تجريبية بس. بيشتغل في CI (web-app-security)، وبيعدّي كمان مع WEB_CUTOVER (قايمة ui-cutover).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, '../tests-merge/harness'));
const { baseUser, ok, summary } = require(path.join(__dirname, '../tests-merge/lib'));
(async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const P = (id, o) => Object.assign({ id, extraFields: [], attachments: [] }, o);
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع تجريبي بإسم طويل شوية عشان نشوف اللف', status: 'active', value: 100000, budget: 50000 }],
    workers: [P('w1', { code: 'WRK-001', name: 'عامل تجريبي', status: 'active', dailyWage: 300, project: 'مشروع تجريبي بإسم طويل شوية عشان نشوف اللف' })],
    employees: [P('e1', { code: 'EMP-001', name: 'موظف تجريبي', status: 'active', salary: 6000 })],
    workerAttendance: [{ id: 'a1', personType: 'worker', personKind: 'worker', personId: 'w1', workerId: 'w1', date: today, status: 'present', days: 1, dayWage: 300, deduction: 0, notes: '', project: 'مشروع تجريبي بإسم طويل شوية عشان نشوف اللف' }],
    ledger: { suppliers: [{ id: 'sp1', name: 'مورد تجريبي', extraFields: [], attachments: [] }], payments: [],
      invoices: [{ id: 'i1', supplierId: 'sp1', invoiceNo: 'F-1', date: today, project: 'مشروع تجريبي بإسم طويل شوية عشان نشوف اللف', baseValue: 1000, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 1000, netInvoice: 1000, isReturn: false, attachments: [] }] },
  };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  // [الشاشة، زرار الإضافة، الخطوات اللي بتوصل له (الكروت/التبويبات بالترتيب — بيتداس على أول عنصر ظاهر)]
  const SCREENS = [
    ['/app/dashboard'], ['/app/projects', '#btnAddProject'], ['/app/workers', '#btnAddWorker', ['#wkBoards .entity-dept-board']],
    ['/app/employees', '#btnAddEmployee', ['.entity-dept-board']], ['/app/worker-attendance', '#btnAddWatt', ['[data-dailies-tab="workers"]', '#dlDepts .board-card']],
    ['/app/worker-dues', '#btnAddWPay', ['[data-dues-tab="workers"]', '#duesDepts .board-card']], ['/app/equipment', '#btnAddEquip', ['#eqBoards .board-card']],
    ['/app/costs', '#btnAddCost', ['[data-cost-tab="workers"]', '[data-show-all="1"]']],
    ['/app/suppliers', '#supNew'], ['/app/supplier-invoices', '#openAddInvoiceModalBtnGlobal'], ['/app/supplier-payments', '#openAddPaymentPageBtn'],
    ['/app/warehouses', '#btnWhAddItem', ['#whTabs [data-tab="items"]']], ['/app/field-items', '#btnAddItem'], ['/app/approvals'], ['/app/alerts'], ['/app/reports/projects'],
  ];
  // العناصر الطالعة برا الشاشة ومش جوه حاوية بتسكرول لوحدها
  const offscreen = () => page.evaluate(() => {
    const W = innerWidth;
    const inScroller = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(s.overflowX) && p.clientWidth < p.scrollWidth + 1 && p.getBoundingClientRect().right <= W + 1 && p.getBoundingClientRect().left >= -1) return true; } return false; };
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const b = el.getBoundingClientRect(); if (!b.width || !b.height) continue;
      if ((b.right > W + 1 || b.left < -1) && !inScroller(el)) out.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}`);
    }
    return { pageOver: document.documentElement.scrollWidth - W, out: out.slice(0, 5) };
  });
  const inView = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return !!b.width && b.left >= -1 && b.right <= innerWidth + 1; }, sel);

  for (const [w, h] of [[1300, 900], [390, 844]]) {
    console.log(`[12.6] عرض ${w}`);
    await page.setViewportSize({ width: w, height: h });
    for (const [route, add, steps] of SCREENS) {
      await page.goto(url + route); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
      let m = await offscreen();
      ok(m.pageOver <= 0 && !m.out.length, `${w} ${route}: مفيش سحب بالعرض`, m);
      if (!add) continue;
      for (const step of steps || []) {
        if (await inView(add)) break;
        await page.waitForSelector(step, { timeout: 8000 }).catch(() => null);
        const el = await page.$(step);
        ok(!!el, `${w} ${route}: ${step} موجود`);
        if (!el) break;
        await el.scrollIntoViewIfNeeded(); await el.click(); await page.waitForLoadState('networkidle'); await page.waitForTimeout(400);
        m = await offscreen();
        ok(m.pageOver <= 0 && !m.out.length, `${w} ${route} بعد ${step}: مفيش سحب بالعرض`, m);
      }
      ok(await inView(add), `${w} ${route}: زرار الإضافة ظاهر وجوه الشاشة`);
      if (!(await inView(add))) continue;
      await page.click(add); await page.waitForTimeout(600);
      m = await offscreen();
      ok(m.pageOver <= 0 && !m.out.length, `${w} ${route}: الفورم جوه الشاشة`, m);
      const save = await page.evaluate(() => {
        const scope = [...document.querySelectorAll('.modal')].filter((e) => e.getBoundingClientRect().width).pop() || document;
        const b = [...scope.querySelectorAll('button')].filter((x) => x.getBoundingClientRect().width && !x.closest('.filters-bar')).find((x) => /^(💾\s*)?(حفظ|إضافة|تسجيل|دفع)/.test(x.innerText.trim()) && !/خانة/.test(x.innerText));
        if (!b) return null;
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        return { text: b.innerText.trim().slice(0, 15), reachable: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === b };
      });
      ok(save && save.reachable, `${w} ${route}: زرار الحفظ يتوصله`, save);
      await page.keyboard.press('Escape'); await page.waitForTimeout(150);
    }
  }
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
