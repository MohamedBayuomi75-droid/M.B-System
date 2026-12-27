// صفحة قسم المحاسبة: شريط الإعدادات، 4 أرقام من السيرفر، تنبيه غير المرحّل، و9 شاشات بروابطها.
// التشغيل: node tests-web/accounts-home-e2e.js   (محتاج build للسيرفر والواجهة + PostgreSQL للاختبار)
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, ok, summary } = require(path.join(__dirname, 'lib/lib'));

(async () => {
  const people = (n, name) => Array.from({ length: n }, (_, i) => ({ id: name + i, name: name + ' ' + (i + 1), active: true }));
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }], workers: people(17, 'عامل'), employees: people(3, 'موظف') };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  try {
    await page.goto(url + '/app/section/accounts');
    await page.waitForSelector('#ahNumbers');
    ok((await page.locator('#ahSettings a').count()) === 3, 'شريط الإعدادات: 3 روابط');
    ok((await page.locator('#ahNumbers [data-num]').count()) === 4, '4 أرقام');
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

    // كل لوحات الأقسام بنفس الشكل: هيدر بوصف، كارت داكن واحد، كل كارت بأيقونة ووصف، الرقم مش متغطي، والوسوم مقروءة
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
        const go = c.querySelector('.hrh-go').getBoundingClientRect(); if (go.bottom > r.bottom || go.right > r.right) bad.push(k + ': جملة الدخول برة الكارت');
      }
      return { n: cards.length, big: cards.filter((c) => c.classList.contains('mb-big')).length, head: document.querySelector('.brd-head .page-sub')?.textContent.trim().length ?? 0, wide: document.documentElement.scrollWidth > innerWidth, bad };
    });
    for (const width of [1400, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const p of ['hr-home', ...['accounts', 'clients', 'warehouses', 'subcontractors', 'equipment', 'projects', 'safety', 'reports', 'archive', 'settings'].map((x) => 'section/' + x), 'hub/ledger', 'hub/banks']) {
        await page.goto(url + '/app/' + p); await page.waitForSelector('#sectionBoards > .mb-big .mb-pin'); await page.waitForLoadState('networkidle').catch(() => undefined);
        const r = await check();
        ok(r.n >= 1 && r.big === 1 && r.head > 5 && !r.wide && !r.bad.length, `لوحات ${p} على عرض ${width}`, r);
      }
    }
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(url + '/app/section/tasks'); await page.waitForSelector('.brd-head .page-sub'); ok(!(await page.$('#sectionBoards')), 'الاعتمادات والمهام: هيدر بوصف وشغلها زي ما هو');
    await page.goto(url + '/app/hr-home'); await page.waitForSelector('[data-board="workers"] .hrh-num');
    ok((await page.innerText('[data-board="workers"] .hrh-num')) === '17', 'عدد العمال');
    // الكارت كله بيفتح الصفحة، والوسم بيفتح شاشته هو
    await page.click('[data-board="workers"] .hrh-go', { force: true }); await page.waitForURL(/\/app\/workers$/); ok(true, 'الضغط في أي حتة في الكارت بيفتحه');
    await page.goto(url + '/app/section/accounts'); await page.click('[data-board="parties"] [data-chip="ledger.suppliers"]'); await page.waitForURL(/\/app\/suppliers$/); ok(true, 'وسم «الموردين» بيفتح الموردين');
  } finally { await browser.close(); }
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
