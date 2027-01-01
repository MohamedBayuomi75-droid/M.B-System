// الشاشة السادسة (الدفعة 5): سجل الأصول والإهلاك والبيع، وخطابات الضمان بغطاء وعمولة، والخطابات الواردة. بيانات تجريبية بس.
// التشغيل: node tests-web/assets-hub-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const { answer } = require(path.join(__dirname, 'lib/ask'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9, projects: [{ id: 'pA', code: 'PRJ-001', name: 'مشروع الشروق', status: 'active' }] };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  let tok = null;
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) tok = h.slice(7); });
  tok = tok || await (await page.waitForFunction(() => WebSession.token())).jsonValue();
  const call = (m, u, body, t) => page.evaluate(async ([m, u, body, t]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2) + Date.now() }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, t]);
  const api = async (m, u, body) => { let r = await call(m, u, body, tok); for (let i = 0; i < 5 && r.status === 401; i++) { await page.waitForTimeout(1000); tok = (await page.evaluate(() => WebSession.token())) || tok; r = await call(m, u, body, tok); } return r; };
  const pick = async (id, text) => { const box = page.locator(`mb-select:has(#${id})`); await box.locator('.mbs-tr').click(); await box.locator('.mbs-sb input').fill(text); await box.locator('.mbs-opt', { hasText: text }).first().click(); };
  const has = (sel, text) => page.waitForFunction(([s, t]) => (document.querySelector(s)?.textContent || '').includes(t), [sel, text], { timeout: 15000 });
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const now = new Date(), y = now.getFullYear(), m = now.getMonth() + 1, pad = (n) => String(n).padStart(2, '0'), day = `${y}-${pad(m)}-01`;

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'هيئة تجريبية' }), up('ledger.suppliers', 's1', { name: 'مورد معدات تجريبي' }), up('equipment', 'e1', { name: 'حفار تجريبي' })] })).status, 200, 'بيانات مصطنعة');
  for (const u of ['accounts/load-template', 'expense-items/sync', 'cost-centers/sync-projects']) ok((await api('POST', '/api/v1/gl/' + u)).status < 300, 'تجهيز ' + u);
  await api('POST', '/api/v1/gl/fiscal-years', { year: y });
  const acc = (await api('GET', '/api/v1/gl/accounts')).body.rows, id = (c) => acc.find((a) => a.code === c).id;
  eq((await api('POST', '/api/v1/gl/treasuries', { code: 'B1', name: 'بنك تجريبي', kind: 'bank', accountId: id('1213') })).status, 201, 'بنك');
  eq((await api('POST', '/api/users', { username: 'as_admin2', password: 'Data#User#2026', name: 'المعتمد', role: 'admin' })).status, 201, 'مستخدم تاني للاعتماد');
  const { request } = require('playwright');
  const ctx2 = await request.newContext({ baseURL: url }), login = await (await ctx2.post('/api/auth/login', { data: { username: 'as_admin2', password: 'Data#User#2026' } })).json();
  const as2 = async (u, data) => { const r = await ctx2.post(u, { headers: { Authorization: 'Bearer ' + login.accessToken, 'Idempotency-Key': 'a2-' + Math.random().toString(36).slice(2) + Date.now() }, data }); return { status: r.status(), body: await r.json() }; };
  for (const t of ['asset-acquisition', 'asset-depreciation', 'asset-disposal', 'asset-payment', 'guarantee-event']) eq((await as2(`/api/v1/gl/posting/templates/${t}/approve`, { note: 'مراجعة' })).status, 201, 'اعتماد قالب ' + t);

  console.log('[الشاشة] 3 تبويبات مفتوحة من كارت لوحة المحاسبة، من غير أقسام مطوية');
  await page.goto(url + '/app/section/accounts'); await page.waitForSelector('[data-board="assets"] h3 a'); await page.click('[data-board="assets"] h3 a');
  await page.waitForSelector('#faTable', { timeout: 20000 });
  eq(new URL(page.url()).pathname, '/app/accounting/assets', 'المسار');
  eq(await page.$$eval('#assetsHub [role="tab"]', (x) => x.map((t) => t.id)), ['assetsTab-assets', 'assetsTab-issued', 'assetsTab-received'], 'التبويبات');
  eq(await page.$$eval('#assetsHub details', (x) => x.length), 0, 'مفيش أقسام مطوية'); ok(await page.isVisible('#depBox') && await page.isVisible('#runsTable'), 'تشغيل الإهلاك ظاهر');

  ok(await page.isVisible('#assetsHeader .page-header-actions #btnNewAsset') && await page.isVisible('#assetsHeader .pt-xlsx'), 'أزرار الإضافة والتصدير في الهيدر');
  const dark = () => page.$$eval('#assetsHub .stats-row > .stat-card', (x) => x.filter((c) => getComputedStyle(c).backgroundImage.includes('gradient')).map((c) => c.querySelector('.num').id));
  eq(await dark(), ['faCost'], 'الكارت الداكن على إجمالي التكلفة');
  if (process.env.OUT) { await page.click('#assetsTab-received'); await page.waitForSelector('#rgTable'); await page.waitForTimeout(900); await page.screenshot({ path: path.join(process.env.OUT, 'hub-received-empty.png'), fullPage: true }); await page.click('#assetsTab-assets'); await page.waitForSelector('#faTable'); }

  console.log('[الأصول] تسجيل آجل على مورد، واعتماد من مستخدم تاني، وإهلاك الشهر');
  await page.click('#btnNewAsset'); await page.waitForSelector('#faModal');
  await page.fill('#fafName', 'حفار 220'); await page.fill('#fafDate', day); await page.fill('#fafCost', '12000'); await page.fill('#fafSalvage', '0'); await page.fill('#fafMethodV', '12');
  ok((await page.innerText('#fafAcc')).includes('1112'), 'حساب الفئة ظاهر');
  await page.selectOption('#fafFund', 'credit'); await pick('fafSup', 'مورد معدات'); await pick('fafEq', 'حفار تجريبي');
  await page.click('#btnSaveAsset'); await page.waitForSelector('#faModal', { state: 'detached' }); await has('#faTable', 'FA-00001'); await has('.fa-st', 'بانتظار الاعتماد');
  eq(await page.$$eval('.fa-approve', (x) => x.length), 0, 'اللي سجّل مالوش زرار اعتماد');
  const a = (await api('GET', '/api/v1/fixed-assets')).body.rows[0];
  eq((await as2(`/api/v1/fixed-assets/${a.id}/approve`, { rev: a.rev })).status, 200, 'اعتماد الأصل');
  await page.reload(); await has('.fa-st', 'نشط'); await has('#depTotal', '1,000.00');
  await page.click('#btnRunDep'); await has('#runsTable', 'DP-'); await has('.run-st', 'بانتظار الاعتماد'); await has('#faPending', '1'); await has('#faPendingBy', 'إهلاك: 1');
  eq(await page.$$eval('.fa-edit', (x) => x.length), 0, 'الأصل المرحّل مالوش زرار تعديل'); eq(await page.$eval('#faTable thead th:last-child', (x) => x.textContent), 'إجراءات', 'عنوان عمود الإجراءات');
  const run = (await api('GET', '/api/v1/fixed-assets/depreciation/runs')).body.rows[0];
  eq((await as2(`/api/v1/fixed-assets/depreciation/runs/${run.id}/approve`, { rev: run.rev })).status, 200, 'اعتماد الإهلاك');
  await page.reload(); await has('.fa-nbv', '11,000.00'); await has('#faNbv', '11,000.00'); ok(/^[^٠-٩]*$/.test(await page.innerText('#faStats')), 'أرقام إنجليزي في الكروت');

  console.log('[البيع] المعاينة بتحسب الربح قبل الحفظ');
  const next = m === 12 ? `${y + 1}-01-05` : `${y}-${pad(m + 1)}-05`;
  await page.click('.fa-dispose'); await page.waitForSelector('#dsModal'); await page.waitForSelector('#dsErr');
  await page.fill('#dsDate', next); await page.fill('#dsAmount', '11500'); await has('#dsResult', '500.00'); ok((await page.innerText('#dsResult')).includes('ربح'), 'ربح 4211');
  await page.click('#dsModal .modal-close');
  await page.click('.fa-open'); await page.waitForSelector('#faView'); ok((await page.innerText('#faView')).includes('5136'), 'تفاصيل الأصل'); await page.click('#faView .modal-close');

  console.log('[تاريخ القطع] تنبيه أحمر بالتاريخ الموحّد، والحفظ مقفول لحد ما التاريخ يتصلّح');
  const cut = (r) => r.fetch().then(async (x) => r.fulfill({ json: { ...(await x.json()), openingDate: `${y + 1}-01-01` } }));
  await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); }); // الـ service worker بيعدّي الطلبات من ورا page.route
  await page.route('**/api/v1/fixed-assets/options', cut); await page.reload(); await page.waitForSelector('.fa-dispose');
  await page.click('.fa-dispose'); await has('#dsEarly', `(1/1/${y + 1})`); ok(await page.isDisabled('#btnSaveDs'), 'حفظ البيع مقفول'); if (process.env.OUT) await page.waitForTimeout(900); if (process.env.OUT) await page.screenshot({ path: path.join(process.env.OUT, 'hub-early.png') }); await page.click('#dsModal .modal-close');
  await page.click('#btnNewAsset'); await has('#fafEarly', `(1/1/${y + 1})`); ok(await page.isDisabled('#btnSaveAsset'), 'حفظ الأصل مقفول');
  await page.fill('#fafDate', `${y + 1}-01-01`); await page.waitForSelector('#fafEarly', { state: 'detached' }); ok(await page.isEnabled('#btnSaveAsset'), 'تاريخ القطع نفسه مقبول'); await page.click('#faModal .modal-close');
  await page.unroute('**/api/v1/fixed-assets/options', cut); await page.reload(); await page.waitForSelector('.fa-dispose');

  console.log('[خطابات صادرة] غطاء ضمن الافتتاحي ثم تحرير بقيد');
  await page.click('#assetsTab-issued'); await page.waitForSelector('#gaTable'); await page.waitForSelector('#gaLive'); eq(await dark(), ['gaLive'], 'الكارت الداكن على السارية');
  await page.click('#btnNewGar'); await page.waitForSelector('#gaModal'); await pick('gafCust', 'هيئة'); await page.fill('#gafTender', 'مناقصة كوبري'); await page.selectOption('#gafType', 'ضمان ابتدائي (مناقصة)');
  await page.fill('#gafAmount', '10000'); await page.fill('#gafCover', '30'); await page.selectOption('#gafFund', 'opening'); await page.click('#btnSaveGar'); await page.waitForSelector('#gaModal', { state: 'detached' });
  await has('.ga-cover', '3,000.00'); await has('#gaHeld', '3,000.00'); ok(await page.$eval('#gaTable tbody .fa-acts', (x) => x.getBoundingClientRect().height < 45), 'أزرار الصف في سطر واحد');
  if (process.env.OUT) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.OUT, 'hub-issued-live.png') }); }
  await page.click('.btn-ga-release'); await page.waitForSelector('#gaActModal'); await pick('gaaTr', 'بنك تجريبي'); await page.click('#btnGaAct'); await page.waitForSelector('.fa-wait');
  const g = (await api('GET', '/api/v1/client-guarantees')).body.items[0];
  const ap = await as2(`/api/v1/guarantee-events/${g.pendingEvent.id}/approve`, { rev: g.pendingEvent.rev }); eq([ap.status, ap.body.message], [200, undefined], 'اعتماد الاسترداد');
  await page.goto(url + '/app/client-guarantees?open=' + g.id); await page.waitForSelector('#gaView'); await has('#geTable', 'استرداد الغطاء'); await has('.ga-eff', 'محرَّر');
  eq((await api('GET', '/api/v1/gl/treasuries/options')).body.rows[0].available, '3000.000000', 'الغطاء رجع للبنك'); await page.click('#gaView .modal-close');

  console.log('[خطابات صادرة] إصدار بغطاء وعمولة من البنك، وتجاوز المتاح مرفوض');
  const issue = async (amount) => { await page.click('#btnNewGar'); await page.waitForSelector('#gaModal'); await pick('gafCust', 'هيئة'); await pick('gafProj', 'الشروق'); await page.fill('#gafAmount', amount); await page.fill('#gafCover', '25'); await page.fill('#gafFee', '100'); await pick('gafTr', '3,000.00'); await page.click('#btnSaveGar'); };
  await issue('90000'); await page.waitForFunction(() => /المتاح|الرصيد/.test(document.querySelector('.toast, #toast, .legacy-toast')?.textContent || document.body.innerText)); ok(await page.isVisible('#gaModal'), 'النافذة فضلت مفتوحة'); await page.click('#gaModal .modal-close');
  await issue('4000'); await page.waitForSelector('#gaModal', { state: 'detached' }); await has('.fa-wait', 'غطاء'); ok((await page.innerText('.fa-wait')).includes('1,000.00'), 'الحركة المنتظرة ظاهرة بمبالغها');

  console.log('[خطابات واردة] تسجيل من مورد');
  await page.click('#assetsTab-received'); await page.waitForSelector('#rgTable'); await page.click('#btnNewRg'); await page.waitForSelector('#rgModal');
  await page.selectOption('#rgfKind', 'supplier'); await pick('rgfParty', 'مورد معدات'); await page.fill('#rgfAmount', '5000'); await page.fill('#rgfIssue', day); await page.click('#btnSaveRg'); await page.waitForSelector('#rgModal', { state: 'detached' });
  await has('#rgTable', 'RG-'); await has('.rg-st', 'ساري'); await page.click('.rg-return'); await page.waitForSelector('#rgActModal'); await page.click('#btnRgAct'); await has('.rg-st', 'مردود');
  console.log('[سداد المورد] من الذمم «علينا»، واعتماد من مستخدم تاني، والمتبقي بيقل');
  await page.goto(url + '/app/receivables'); await page.waitForSelector('#oiOut'); await page.click('#oiOut'); await has('#oiTable', 'حفار 220'); ok((await page.innerText('#oiTable')).includes('مورد معدات تجريبي'), 'المورد والأصل في علينا');
  // المبلغ أكبر من المتاح في البنك: النافذة بتقول الناقص كام، والحفظ مقفول
  await page.click('.oi-pay'); await page.waitForSelector('#pwDueLine'); await page.selectOption('#pwMethod', 'تحويل بنكي'); await page.fill('#pwAmount', '4000'); if (!(await page.inputValue('#pwTreasury'))) await page.selectOption('#pwTreasury', { index: 1 }); await page.waitForSelector('#pwShort'); ok(await page.isDisabled('#pwSave'), 'المتاح مش كفاية: الحفظ مقفول');
  await page.fill('#pwAmount', '2000'); await page.click('#pwSave:not([disabled])'); await page.waitForSelector('#pwModal', { state: 'detached' }); await has('#oiTable', 'منه 2,000.00 بانتظار الاعتماد'); await has('#payDone', 'بانتظار الاعتماد');
  const ap1 = (await api('GET', '/api/v1/fixed-assets/payments')).body.rows[0]; eq((await as2(`/api/v1/fixed-assets/payments/${ap1.id}/approve`, { rev: ap1.rev })).status, 200, 'اعتماد السداد');
  await page.goto(url + '/app/accounting/assets?open=' + a.id); await page.waitForSelector('#faView'); await has('#faDue', '10,000.00'); await has('#faPays', 'AP-');
  await page.click('#btnPayAsset'); await page.waitForSelector('#apModal'); await page.fill('#apAmount', '99999'); await pick('apTr', 'بنك تجريبي'); await page.click('#btnSaveAp'); await page.waitForFunction(() => /أكبر من المتبقي/.test(document.body.innerText)); ok(await page.isVisible('#apModal'), 'تجاوز المتبقي مرفوض');
  { const i = errors.findIndex((e) => /status of 400/.test(e)); if (i >= 0) errors.splice(i, 1); } // الرفض المقصود فوق
  await page.fill('#apAmount', '500'); await page.click('#btnSaveAp'); await page.waitForSelector('#apModal', { state: 'detached' }); await has('#faPays', 'بانتظار الاعتماد');
  void answer(page, 'تجربة إلغاء'); await page.click('#faPays .ap-cancel'); await has('#faPays', 'ملغي'); await page.click('#faView .modal-close');
  await has('#dueTable', '10,000.00'); await has('#payTable', 'معتمد');

  if (process.env.OUT) for (const t of ['assets', 'issued', 'received']) { await page.click('#assetsTab-' + t); await page.waitForTimeout(1200); await page.screenshot({ path: path.join(process.env.OUT, `hub-${t}.png`), fullPage: true }); }
  if (process.env.OUT) { await page.click('#assetsTab-assets'); await page.waitForSelector('#btnNewAsset'); await page.click('#btnNewAsset'); await page.waitForTimeout(800); await page.screenshot({ path: path.join(process.env.OUT, 'hub-asset-form.png') }); await page.click('#faModal .modal-close'); await page.click('#assetsTab-issued'); await page.waitForSelector('#gaTable'); await page.click('#btnNewGar'); await page.waitForTimeout(800); await page.screenshot({ path: path.join(process.env.OUT, 'hub-gar-form.png') }); }
  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
