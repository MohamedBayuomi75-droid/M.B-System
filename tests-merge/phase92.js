// المرحلة 12 (الحزمة 12.1 — DEC-0152): عناصر P0 في البرنامج القديم اللي ماكانش ليها أي اختبار بيلمسها (TRACEABILITY_MATRIX §3).
// البرنامج القديم لسه شغّال لحد التشغيل الفعلي، فسلوكه الحالي بيتثبّت هنا زي ما هو (مفيش تعديل في الكود القديم).
//  [1] المشترك: addAudit، وdeleteProjectById، وaddExtraFieldRow، وupdateBulkBar، وsaveDataNetwork
//  [2] العملاء: clRecalcContractValue، وclGuaranteeTotalsHtml
//  [3] التكاليف (الشاشة الكاملة): ensureCostItemPool، وcostLines، وcostItemText، وsaveCostItemSuggestion، وremoveCostItemSuggestion،
//      وfilteredCosts، وcostPersonBalance، وcostSectionsFor، وcostTabIdForKind
//  [4] بنود المصروفات: saveExpenseItemSuggestion، وremoveExpenseItemSuggestion، وsaveVehicleExpenseItem
//  [5] المستحقات والتقارير: duesEntityKind، وrepDuesFull
//  [6] أرشيف الموردين: archSummary
// بيشتغل في وضع الملف وفي WEB_MODE=1.
const { openApp, WEB } = require('./harness');
const { ok, eq, summary, baseUser } = require('./lib');
(async () => {
  const P = (id, o) => Object.assign({ id, extraFields: [], attachments: [] }, o);
  const seed = {
    users: [baseUser], schemaVersion: 9,
    projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }, { id: 'pB', code: 'PRJ-002', name: 'برج النيل', status: 'active' }],
    workers: [P('w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 300 })],
    drivers: [P('d1', { code: 'DRV-001', name: 'أحمد السواق', status: 'active', dailyWage: 280 })],
    supervisors: [P('s1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active', dailyWage: 400 })],
    employees: [P('e1', { code: 'EMP-001', name: 'منى المحاسبة', status: 'active', salary: 6000 })],
    workerAttendance: [{ id: 'a1', personId: 'w1', workerId: 'w1', personType: 'worker', personKind: 'worker', date: '2026-03-01', status: 'present', days: 1, dayWage: 300, deduction: 0, project: 'مشروع الشروق', notes: '' }],
    costs: [
      { id: 'c1', date: '2026-03-02', personKind: 'worker', personId: 'w1', project: 'مشروع الشروق', item: 'مواصلات', amount: 50, notes: '', section: '', extraFields: [] },
      { id: 'c2', date: '2026-03-05', personKind: 'worker', personId: 'w1', project: 'برج النيل', lines: [{ item: 'خامات', amount: 70.5 }, { item: 'وقود', amount: 30 }], notes: '', section: '', extraFields: [] },
      { id: 'c3', date: '2026-03-04', personKind: 'driver', personId: 'd1', project: 'برج النيل', item: 'وقود', amount: 120, notes: '', section: '', extraFields: [] },
    ],
  };
  const { browser, page, errors } = await openApp(seed);

  console.log('[1] core: audit, project delete, extra fields, bulk bar, network save');
  const audit = await page.evaluate(() => {
    const before = (DATA.auditLog || []).length;
    addAudit('test-action', 'تفاصيل');
    const top = DATA.auditLog[0];
    for (let i = 0; i < 3005; i++) addAudit('fill', String(i));
    return { grew: DATA.auditLog.length > before, top: { action: top.action, details: top.details, hasAt: /^\d{4}-\d\d-\d\dT/.test(top.at), hasId: !!top.id, hasUser: !!top.user }, capped: DATA.auditLog.length, newestFirst: DATA.auditLog[0].details === '3004' };
  });
  eq(audit.top, { action: 'test-action', details: 'تفاصيل', hasAt: true, hasId: true, hasUser: true }, 'addAudit: entry with id, time, user, action, details');
  ok(audit.newestFirst && audit.capped === 3000, 'addAudit: newest first, capped at 3000 entries', audit);
  eq(await page.evaluate(() => { deleteProjectById('pA'); return DATA.projects.map((p) => p.id); }), ['pB'], 'deleteProjectById removes only that project');
  eq(await page.evaluate(() => { deleteProjectById('nope'); return DATA.projects.length; }), 1, 'deleteProjectById with an unknown id changes nothing');
  const ef = await page.evaluate(() => {
    const w = document.createElement('div'); w.id = 'efTestWrap'; document.body.appendChild(w);
    addExtraFieldRow('efTestWrap', 'IBAN', 'EG00<b>');
    addExtraFieldRow('efTestWrap', 'رقم', '7');
    const vals = Array.from(w.querySelectorAll('.ef-value')).map((i) => [i.getAttribute('data-ef-label'), i.value]);
    w.querySelector('.ef-remove').click();
    const after = w.querySelectorAll('.extra-field-row').length;
    addExtraFieldRow('missingWrap', 'x', 'y');
    return { vals, after, noB: !w.querySelector('b') };
  });
  eq(ef, { vals: [['IBAN', 'EG00<b>'], ['رقم', '7']], after: 1, noB: true }, 'addExtraFieldRow: rows with label + value (escaped), ✕ removes a row, missing wrap ignored');
  const bulk = await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<div id="bulkBar_zz" hidden><span id="bulkCount_zz"></span></div><input type="checkbox" id="checkAll_zz"><input type="checkbox" class="row-check" data-kind="zz" data-id="r1"><input type="checkbox" class="row-check" data-kind="zz" data-id="r2">');
    const s = getBulkSet('zz'); const st = () => ({ hidden: document.getElementById('bulkBar_zz').hidden, count: document.getElementById('bulkCount_zz').textContent, checks: Array.from(document.querySelectorAll('.row-check[data-kind="zz"]')).map((c) => c.checked), all: document.getElementById('checkAll_zz').checked });
    updateBulkBar('zz'); const a = st();
    s.add('r1'); updateBulkBar('zz'); const b = st();
    s.add('r2'); updateBulkBar('zz'); const c = st();
    return [a, b, c];
  });
  eq(bulk, [
    { hidden: true, count: '0', checks: [false, false], all: false },
    { hidden: false, count: '1', checks: [true, false], all: false },
    { hidden: false, count: '2', checks: [true, true], all: true },
  ], 'updateBulkBar: count, bar visibility, row checks and «select all» follow the selection');
  // وضع الشبكة القديم (سيرفر الشبكة المحلية في الديسكتوب) بس — في الويب الحفظ بيعدّي على /api/sync (مغطّى في اختبارات الويب)
  if (!WEB) {
    const net = await page.evaluate(async () => {
      const real = window.apiSaveData; const calls = [];
      const restoreToast = window.showToast; const toasts = []; window.showToast = (m) => toasts.push(m);
      window.apiSaveData = async (d, v) => { calls.push({ v, hasProjects: Array.isArray(d.projects) }); return { ok: false, status: 500, error: 'boom' }; };
      const r1 = await saveDataNetwork();
      window.apiSaveData = async () => ({ ok: true, version: 9, data: Object.assign({}, DATA, { projects: [{ id: 'pM', code: 'PRJ-009', name: 'مدموج من مستخدم تاني', status: 'active' }] }) });
      const r2 = await saveDataNetwork();
      const merged = DATA.projects.map((p) => p.id);
      window.apiSaveData = real; window.showToast = restoreToast;
      return { r1, r2, calls, toasts, merged };
    });
    ok(net.r1 === false && net.toasts.includes('boom') && net.calls[0].hasProjects, 'saveDataNetwork: a server error returns false and shows it (nothing applied)', net);
    // بعد الدمج migrateLegacyFields بيرجّع المشروع اللي اليوميات لسه بتشاور عليه بالاسم (سلوك القديم)
    ok(net.r2 === true && net.merged[0] === 'pM' && net.merged.length === 2, 'saveDataNetwork: success applies the merged copy from the server (then the usual migrations)', net);
  }

  console.log('[2] clients: contract value, guarantees totals');
  const k = await page.evaluate(() => {
    const k1 = { value: 1000, changeOrders: [{ id: 'v1', status: 'معتمد', amount: 250.555 }, { id: 'v2', status: 'مسودة', amount: 999 }, { id: 'v3', status: 'مرفوض', amount: 5 }] };
    clRecalcContractValue(k1, 1000); const a = { o: k1.originalValue, v: k1.value };
    k1.changeOrders.push({ id: 'v4', status: 'معتمد', amount: -50 }); clRecalcContractValue(k1, 99999); const b = { o: k1.originalValue, v: k1.value };
    const k2 = { value: '', changeOrders: [] }; clRecalcContractValue(k2); const c = { o: k2.originalValue, v: k2.value };
    return [a, b, c];
  });
  eq(k, [{ o: 1000, v: 1250.56 }, { o: 1000, v: 1200.56 }, { o: 0, v: 0 }], 'clRecalcContractValue: value = original + approved only, original kept, 2 decimals');
  const g = await page.evaluate(() => {
    const h = clGuaranteeTotalsHtml({ live: 1500, liveCount: 2, expired: 300, expiredCount: 1, soon: 1, released: 200, seized: 0 }, 75);
    const h2 = clGuaranteeTotalsHtml({ live: 0, liveCount: 0, expired: 0, expiredCount: 0, soon: 0, released: 0, seized: 40 }, null);
    const lbls = (x) => { const d = document.createElement('div'); d.innerHTML = x; return Array.from(d.querySelectorAll('.stat-card')).map((c) => [c.querySelector('.num').textContent.trim(), c.querySelector('.lbl').textContent.trim()]); };
    return { a: lbls(h), b: lbls(h2).map((x) => x[1]), m: [fmtMoney(1500), fmtMoney(300), fmtMoney(200), fmtMoney(75)], days: CL_GUARANTEE_ALERT_DAYS };
  });
  eq(g.a, [[g.m[0], 'ضمانات سارية (2)'], [g.m[1], 'ضمانات منتهية (1)'], ['1', `تنتهي خلال ${g.days} يوم`], [g.m[2], 'محرَّرة'], [g.m[3], 'محتجز من المستخلصات']], 'clGuaranteeTotalsHtml: live / expired / soon / released / retained cards');
  ok(g.b.includes('مصادَرة') && !g.b.includes('محتجز من المستخلصات'), 'clGuaranteeTotalsHtml: seized card only when > 0, retained only when given', g.b);

  console.log('[3] costs (full screen)');
  const cost = await page.evaluate(() => {
    delete DATA.costItemPools; delete DATA.costItemHidden;
    ensureCostItemPool();
    const pools = Object.keys(DATA.costItemPools).sort().join();
    const lines = [costLines(DATA.costs[0]), costLines(DATA.costs[1]), costLines({ item: ' x ', amount: '12.345' }), costLines(null)];
    const texts = [costItemText(DATA.costs[0]), costItemText(DATA.costs[1]), costItemText({ lines: [{ item: '', amount: 5 }, { item: 'شاي', amount: 3 }] })];
    const fmt = [fmtNum(70.5), fmtNum(30), fmtNum(5), fmtNum(3)];
    saveCostItemSuggestion('  بند جديد  ', 'worker'); saveCostItemSuggestion('بند جديد', 'worker'); saveCostItemSuggestion('مواصلات', 'worker'); saveCostItemSuggestion('', 'worker');
    const afterSave = DATA.costItemPools.worker.slice();
    removeCostItemSuggestion('بند جديد', 'worker'); removeCostItemSuggestion('مواصلات', 'worker');
    const afterRemove = { pool: DATA.costItemPools.worker.slice(), hidden: DATA.costItemHidden.worker.slice(), sugg: costItemSuggestions('worker').includes('مواصلات') };
    saveCostItemSuggestion('مواصلات', 'worker');
    const unhidden = !DATA.costItemHidden.worker.includes('مواصلات') && costItemSuggestions('worker').includes('مواصلات');
    return { pools, lines, texts, fmt, afterSave, afterRemove, unhidden };
  });
  eq(cost.pools, 'driver,employee,equipment,supervisor,worker', 'ensureCostItemPool: a pool and a hidden list for each of the 5 kinds');
  eq(cost.lines, [[{ item: 'مواصلات', amount: 50 }], [{ item: 'خامات', amount: 70.5 }, { item: 'وقود', amount: 30 }], [{ item: 'x', amount: 12.35 }], [{ item: '', amount: 0 }]], 'costLines: old single-item record = one line, lines kept, amounts toInt');
  eq(cost.texts, ['مواصلات', `خامات ${cost.fmt[0]} + وقود ${cost.fmt[1]}`, `بدون بند ${cost.fmt[2]} + شاي ${cost.fmt[3]}`], 'costItemText: one item = its name, several = «item amount + …»');
  eq(cost.afterSave, ['بند جديد'], 'saveCostItemSuggestion: trimmed, no duplicates, defaults and empty not added');
  eq(cost.afterRemove, { pool: [], hidden: ['بند جديد', 'مواصلات'], sugg: false }, 'removeCostItemSuggestion: removed from the pool and hidden (defaults too)');
  ok(cost.unhidden, 'saveCostItemSuggestion on a hidden item shows it again');
  const flt = await page.evaluate(() => {
    const ids = () => filteredCosts().map((c) => c.id);
    const save = Object.assign({}, costFilters);
    const r = {};
    costFilters = { q: '', personKind: '', personId: '', item: '', project: '', from: '', to: '' }; r.all = ids();
    costFilters.personKind = 'worker'; r.kind = ids();
    costFilters.item = 'وقود'; r.item = ids();
    costFilters = { q: '', personKind: '', personId: '', item: '', project: 'برج', from: '', to: '' }; r.project = ids();
    costFilters = { q: '', personKind: '', personId: '', item: '', project: '', from: '2026-03-03', to: '2026-03-04' }; r.dates = ids();
    costFilters = { q: 'السواق', personKind: '', personId: '', item: '', project: '', from: '', to: '' }; r.q = ids();
    costFilters = { q: '', personKind: '', personId: 'd1', item: '', project: '', from: '', to: '' }; r.person = ids();
    costFilters = save;
    return r;
  });
  eq(flt, { all: ['c2', 'c3', 'c1'], kind: ['c2', 'c1'], item: ['c2'], project: ['c2', 'c3'], dates: ['c3'], q: ['c3'], person: ['c3'] }, 'filteredCosts: kind, person, item (any line), project (contains), dates, search; newest first');
  const bal = await page.evaluate(() => ({
    w: [costPersonBalance('worker', 'w1'), workerBalance('w1')], d: [costPersonBalance('driver', 'd1'), driverBalance('d1')],
    e: [costPersonBalance('employee', 'e1'), employeeBalance('e1')], s: [costPersonBalance('supervisor', 's1'), supervisorWageStatement('s1').totalBal],
    eq: costPersonBalance('equipment', 'q1'), bad: costPersonBalance('worker', undefined) === costPersonBalance('worker', undefined),
  }));
  ok(bal.w[0] === bal.w[1] && bal.d[0] === bal.d[1] && bal.e[0] === bal.e[1] && bal.s[0] === bal.s[1], 'costPersonBalance = the person\'s own balance (worker / driver / employee / supervisor)', bal);
  ok(bal.w[0] !== 0, 'costPersonBalance: the worker has a non-zero balance in the fixture', bal.w);
  eq(bal.eq, 0, 'costPersonBalance: equipment has no person balance (0)');
  const sec = await page.evaluate(() => {
    delete DATA.costSections; const a = costSectionsFor('workers'); a.push('قسم'); const same = costSectionsFor('workers') === a;
    return { same, stored: DATA.costSections.workers, tabs: ['worker', 'supervisor', 'driver', 'employee', 'equipment', 'other', undefined].map(costTabIdForKind) };
  });
  eq(sec, { same: true, stored: ['قسم'], tabs: ['workers', 'supervisors', 'drivers', 'employees', 'equipment', 'workers', 'workers'] }, 'costSectionsFor keeps one list per tab; costTabIdForKind maps kinds (unknown → workers)');

  console.log('[4] expense item suggestions');
  const exp = await page.evaluate(() => {
    delete DATA.expenseItemPools; delete DATA.expenseItemHidden;
    saveExpenseItemSuggestion(' شاي ', 'worker'); saveExpenseItemSuggestion('شاي', 'worker'); saveExpenseItemSuggestion('', 'worker');
    saveExpenseItemSuggestion('غريب', 'nonsense');
    saveVehicleExpenseItem('any', 'زيت');
    const a = { worker: DATA.expenseItemPools.worker.filter((x) => x === 'شاي').length, sup: DATA.expenseItemPools.supervisor.includes('غريب'), eq: DATA.expenseItemPools.equipment.includes('زيت') };
    removeExpenseItemSuggestion('شاي', 'worker');
    const b = { gone: !DATA.expenseItemPools.worker.includes('شاي'), hidden: (DATA.expenseItemHidden.worker || []).includes('شاي') };
    return { a, b };
  });
  eq(exp, { a: { worker: 1, sup: true, eq: true }, b: { gone: true, hidden: true } }, 'expense items: save trims + no duplicates, unknown kind → supervisor, vehicle item → equipment pool, remove hides it');

  console.log('[5] dues + dues report');
  eq(await page.evaluate(() => ['workers', 'supervisors', 'drivers', 'employees', 'equipment', 'other', ''].map(duesEntityKind)), ['worker', 'supervisor', 'driver', 'employee', 'equipment', 'other', 'worker'], 'duesEntityKind: board id → entity kind (unknown passes through, empty → worker)');
  const rep = await page.evaluate(() => {
    const r = { from: '2026-03-01', to: '2026-03-31' };
    const html = repDuesFull(r);
    const d = document.createElement('div'); d.innerHTML = html;
    const cards = Array.from(d.querySelectorAll('.stats-row .stat-card')).slice(0, 3).map((c) => c.querySelector('.num').textContent.trim());
    const wDue = workerDueAmount('w1', r.from, r.to), wPaid = workerPaidTotal('w1', r.from, r.to);
    const sal = toInt(DATA.employees[0].salary);
    return { cards, hasWorker: html.includes('عامل أول'), hasEmployee: html.includes('منى المحاسبة'), wDue, wPaid, sal, fm: (n) => n };
  });
  ok(rep.hasWorker && rep.hasEmployee, 'repDuesFull: lists people with a due / paid / balance');
  ok(rep.wDue > 0 && rep.cards.length === 3, 'repDuesFull: totals cards (due / paid / balance) from the same dues functions', rep);

  console.log('[6] supplier archive summary');
  eq(await page.evaluate(() => archSummary('<b>3</b> مجلد')), '<p style="margin:0 0 12px;font-size:13px;color:var(--ink-soft);">' + '<b>3</b> مجلد' + '</p>', 'archSummary: summary line wrapper');

  await browser.close();
  summary(errors);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
