// صفحة قسم المحاسبة: شريط الإعدادات، 4 أرقام من السيرفر، تنبيه غير المرحّل، و9 شاشات بروابطها.
// التشغيل: node tests-web/accounts-home-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));

(async () => {
  const people = (n, name) => Array.from({ length: n }, (_, i) => ({ id: name + i, name: name + ' ' + (i + 1), active: true }));
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }], workers: people(17, 'عامل'), employees: people(3, 'موظف') };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  try {
    await page.goto(url + '/app/section/accounts');
    await page.waitForSelector('#ahNumbers');
    ok((await page.locator('#ahSettings a').count()) === 6, 'شريط الإعدادات: 6 روابط');
    ok((await page.locator('#ahNumbers [data-num]').count()) === 4, '4 أرقام');
    await page.waitForLoadState('networkidle'); ok(!(await page.$('#ahDifferences')), 'مفيش فرق: جدول الأسباب مش ظاهر');
    ok(!/[٠-٩]/.test(await page.innerText('app-accounts-home')) && /ج\.م/.test(await page.innerText('#ahNumbers')), 'أرقام اللوحة إنجليزي');
    if (process.env.OUT) { await page.waitForTimeout(900); await page.screenshot({ path: path.join(process.env.OUT, 'home.png'), fullPage: true }); }
    ok((await page.locator('#sectionBoards [data-board]').count()) === 9, '9 شاشات');
    for (const s of ['expenses', 'banks', 'parties', 'costs', 'revenue', 'assets', 'journals', 'ledger', 'statements']) {
      const href = await page.getAttribute(`[data-board="${s}"] h3 a`, 'href');
      ok(!!href && href.startsWith('/app/'), 'رابط شاشة ' + s);
    }
    await page.click('[data-board="expenses"] h3 a');
    await page.waitForSelector('#expensesPage');
    ok(new URL(page.url()).pathname === '/app/expenses', 'المصروفات بتفتح');

    // كل لوحات الأقسام بنفس الشكل: هيدر بوصف، كارت داكن واحد، كل كارت برسمة صفحته ووصف، الرقم مش متغطي، والوسوم مقروءة
    const check = () => page.evaluate(() => {
      const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (el) => { const s = getComputedStyle(el), a = lum(s.color), b = lum(s.backgroundColor); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
      const hit = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
      const cards = [...document.querySelectorAll('#sectionBoards > .hrh-card')], bad = [];
      for (const c of cards) {
        const k = c.dataset.board, n = c.querySelector('.hrh-num'), r = c.getBoundingClientRect();
        if (!c.querySelector('.hrh-sub').textContent.trim()) bad.push(k + ': من غير وصف');
        if (n && (/[^\d,]/.test(n.textContent) || n.scrollHeight > n.clientHeight + 1 || hit(n.getBoundingClientRect(), c.querySelector('.mb-pin').getBoundingClientRect()))) bad.push(k + ': الرقم مقصوص أو متغطي');
        for (const x of c.querySelectorAll('.hrh-chip')) if (ratio(x) < 4.5) bad.push(k + ': وسم مش مقروء ' + ratio(x).toFixed(1));
        const pic = c.querySelector('.hrh-pic svg')?.getBoundingClientRect(); if (!pic || pic.height < 60 || pic.bottom > c.querySelector('.hrh-top').getBoundingClientRect().top + 1 || pic.right > r.right) bad.push(k + ': الرسمة ناقصة أو مش في مكانها');
      }
      return { n: cards.length, big: cards.filter((c) => c.classList.contains('mb-big')).length, head: document.querySelector('.brd-head .page-sub')?.textContent.trim().length ?? 0, wide: document.documentElement.scrollWidth > innerWidth, bad };
    });
    for (const width of [1400, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const p of ['hr-home', ...['accounts', 'clients', 'warehouses', 'subcontractors', 'equipment', 'projects', 'safety', 'reports', 'archive', 'settings'].map((x) => 'section/' + x)]) {
        await page.goto(url + '/app/' + p); await page.waitForSelector('#sectionBoards > .mb-big .mb-pin'); await page.waitForLoadState('networkidle').catch(() => undefined);
        const r = await check();
        ok(r.n >= 1 && r.big === 1 && r.head > 5 && !r.wide && !r.bad.length, `لوحات ${p} على عرض ${width}`, r);
      }
    }
    // 9 كروت في صفوف كاملة: مفيش فراغ في آخر أي صف على أي عرض
    for (const width of [1920, 1400, 900, 390]) {
      await page.setViewportSize({ width, height: 900 }); await page.goto(url + '/app/section/accounts'); await page.waitForSelector('#sectionBoards > .mb-big .mb-pin'); await page.waitForTimeout(300);
      const r = await page.$$eval('#sectionBoards > .hrh-card', (cards) => { const g = cards[0].parentElement, s = getComputedStyle(g), b = g.getBoundingClientRect(), l = b.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth), e = b.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth), rows = {}; for (const c of cards) { const x = c.getBoundingClientRect(); (rows[Math.round(x.top)] ??= []).push(x); } return Object.values(rows).map((x) => ({ n: x.length, full: Math.min(...x.map((y) => y.left)) <= l + 2 && Math.max(...x.map((y) => y.right)) >= e - 2 })); });
      ok(r.every((x) => x.full) && Math.max(...r.map((x) => x.n)) === (width >= 1400 ? 3 : width === 900 ? 2 : 1), 'كروت الحسابات متوازنة على عرض ' + width, r);
    }
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(url + '/app/section/tasks'); await page.waitForSelector('.brd-head .page-sub'); ok(!(await page.$('#sectionBoards')), 'الاعتمادات والمهام: هيدر بوصف وشغلها زي ما هو');
    await page.goto(url + '/app/hr-home'); await page.waitForSelector('[data-board="workers"] .hrh-num');
    ok((await page.innerText('[data-board="workers"] .hrh-num')) === '17', 'عدد العمال');
    // الكارت كله بيفتح الصفحة، والوسم بيفتح شاشته هو
    await page.click('[data-board="workers"] .hrh-pic', { force: true }); await page.waitForURL(/\/app\/workers$/); ok(true, 'الضغط في أي حتة في الكارت بيفتحه');
    await page.goto(url + '/app/section/accounts'); await page.click('[data-board="parties"] [data-chip="ledger.suppliers"]'); await page.waitForURL(/\/app\/suppliers$/); ok(true, 'وسم «الموردين» بيفتح الموردين');
    // الأسماء الموحّدة (2026-12-27): الكارت = عنوان الشاشة = تبويب المتصفح
    const clean = (t) => (t || '').replace(/\uFE0F/g, '').replace(/[^\p{L}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    const NAMES = {
      'hr-home': { employees: 'الموظفون', supervisors: 'المشرفون', departments: 'الوظائف' },
      'section/clients': { 'clients.comparison': 'مقارنة المقايسة بالمنفّذ', 'clients.crm': 'متابعة فرص العملاء' },
      'section/warehouses': { 'ledger.suppliers': 'الموردون', 'ledger.invoices': 'فواتير الموردين', 'ledger.categories': 'الاقتراحات' },
      'section/subcontractors': { 'subcontractors.home': 'مقاولو الباطن', 'subcontractors.certificates': 'مستخلصات مقاولي الباطن' },
      'section/equipment': { equipment: 'المعدات والمركبات', transfers: 'حركة ونقل الموارد' },
      'section/reports': { reports: 'تقارير الموارد البشرية', 'ledger.reports': 'تقارير الموردين', 'costs.all': 'تكاليف المشروعات والتشغيل', 'gl.reports': 'دفتر الأستاذ وميزان المراجعة' },
      'section/archive': { archive: 'أرشيف الموارد البشرية', 'company.docs': 'أرشيف الشركة', 'archive.supply': 'أرشيف المخازن والموردين', 'clients.archive': 'أرشيف العملاء', 'accounts.archive': 'أرشيف الحسابات', 'archive.trash': 'سلة الأرشيف' }, 'section/settings': { backup: 'إعدادات الشركة', users: 'المستخدمون والصلاحيات' },
      'section/accounts': { banks: 'الخزائن والبنوك والشيكات', parties: 'الذمم والمدفوعات (لنا وعلينا)', journals: 'القيود اليومية', ledger: 'دفتر الأستاذ وميزان المراجعة' },
    };
    for (const [p, names] of Object.entries(NAMES)) for (const [key, name] of Object.entries(names)) {
      await page.goto(url + '/app/' + p); await page.waitForSelector(`[data-board="${key}"] .hrh-link`);
      const card = clean(await page.innerText(`[data-board="${key}"] .hrh-link`)), want = clean(name);
      await page.click(`[data-board="${key}"] .hrh-link`);
      const got = await page.waitForFunction((w) => {
        const c = (t) => (t || '').replace(/\uFE0F/g, '').replace(/[^\p{L}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
        return c(document.title).startsWith(w) && [...document.querySelectorAll('h1, h2, h3')].some((h) => c(h.textContent) === w);
      }, want, { timeout: 15000 }).then(() => true, () => false);
      ok(card === want && got, 'الاسم واحد في الكارت والشاشة والتبويب: ' + name, { card, title: await page.title() });
    }
    await page.goto(url + '/app/section/clients'); await page.waitForSelector('[data-board="clients.guarantees"]'); ok(clean(await page.innerText('[data-board="clients.guarantees"] .hrh-link')) === 'خطابات الضمان', 'كارت خطابات الضمان');
    for (const old of ['worker-dues', 'supplier-payments', 'client-collections']) { await page.goto(url + '/app/' + old); await page.waitForURL(/\/app\/receivables\?/); await page.waitForSelector('#partiesHub [role="tab"]'); ok(await page.waitForFunction(() => document.title.startsWith('الذمم والمدفوعات (لنا وعلينا)'), null, { timeout: 15000 }).then(() => true, () => false), 'الرابط القديم بيفتح الصفحة الموحّدة: ' + old); }
    for (const name of ['دليل الحسابات', 'مراكز التكلفة', 'الفترات المالية والإقفال', 'الأرصدة الافتتاحية', 'مطابقة الحسابات الفرعية', 'قوالب الترحيل']) {
      await page.goto(url + '/app/section/accounts'); await page.click(`#ahSettings a:has-text("${name}")`);
      ok(await page.waitForFunction((w) => document.title.includes(w) && [...document.querySelectorAll('h1, h2, h3')].some((h) => h.textContent.includes(w)), name, { timeout: 15000 }).then(() => true, () => false), 'رابط الإعدادات بيفتح شاشة بنفس الاسم: ' + name, await page.title());
    }
    await page.goto(url + '/app/section/accounts'); await page.waitForSelector('[data-board="parties"] .hrh-chip'); eq(await page.$$eval('[data-board="parties"] .hrh-chip', (x) => x.map((c) => c.textContent.replace(/[\d,]/g, '').trim())), ['علينا', 'لنا', 'سجل المدفوعات والمقبوضات', 'حسابات العملاء', 'الموردون'], 'وسوم الكارت: التلات تبويبات وبعدهم ملفات العملاء والموردين');
    for (const s of ['accounts', 'suppliers', 'clients', 'hr', 'equipment']) { await page.goto(url + '/app/section/' + s); await page.waitForSelector('#nav'); await page.waitForLoadState('networkidle'); const left = (await page.evaluate(() => document.body.innerText)).match(/مستحقات الأفراد والمعدات|دفعات الموردين|تحصيلات العملاء/g); eq(left, null, 'مفيش أي أثر للصفحات القديمة في قسم ' + s); }
    const nav = await page.innerText('#nav'); ok(nav.includes('المخازن والموردون') && nav.includes('مقاولو الباطن'), 'أسماء الأقسام في القايمة');
    const seen = await page.evaluate(() => document.body.innerText); ok(!/الخزاين|الوظايف|معدات ومركبات/.test(seen), 'مفيش إملاء قديم');
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
