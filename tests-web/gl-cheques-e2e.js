// دورة الشيكات: شاشة «الشيكات» (واردة تحت التحصيل، صادرة تحت الصرف، الإشعارات) وإنشاء/إلغاء إشعار.
// التشغيل: node tests-web/gl-cheques-e2e.js (build للسيرفر والواجهة + PostgreSQL).
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
const { answer } = require(path.join(__dirname, 'lib/ask'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 12) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل شيكات' }), up('ledger.suppliers', 's1', { name: 'مورد شيكات', openingBalance: 0, extraFields: [], attachments: [] })] })).status, 200, 'بيانات تجريبية');
  await api('POST', '/api/v1/gl/accounts/load-template');
  const accs = (await api('GET', '/api/v1/gl/accounts')).body.rows; const bankAcc = accs.find((a) => a.code === '1213').id;
  const bank = await api('POST', '/api/v1/gl/treasuries', { code: 'BANK-1', name: 'بنك الشيكات', kind: 'bank', accountId: bankAcc, bankName: 'بنك', accountNo: '1' }); eq(bank.status, 201, 'بنك');
  // رصيد للبنك: صرف الشيك مايتعدّاش المتاح
  await api('POST', '/api/v1/gl/fiscal-years', { year: 2027 });
  const fm = (await api('POST', '/api/users', { username: 'chq_fm', password: 'Data#User#2026', name: 'المدير المالي', role: 'financeManager' })).body;
  await api('PUT', '/api/users/' + (fm.user || fm).id + '/doc-actions', { approve: true });
  const fmCtx = await require('playwright').request.newContext({ baseURL: url });
  const fmLogin = await (await fmCtx.post('/api/auth/login', { data: { username: 'chq_fm', password: 'Data#User#2026' } })).json();
  const asFm = async (u, data) => (await fmCtx.post(u, { headers: { Authorization: 'Bearer ' + fmLogin.accessToken, 'Idempotency-Key': 'fm-' + Math.random().toString(36).slice(2) }, data })).status();
  await api('POST', '/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' });
  await api('POST', '/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: (fm.user || fm).id || fmLogin.user.id }] }] });
  let fj = (await api('POST', '/api/v1/gl/journals', { date: '2027-01-02', description: 'إيداع رأس مال', lines: [{ accountId: bankAcc, debit: '1000', credit: '0' }, { accountId: accs.find((a) => a.code === '3111').id, debit: '0', credit: '1000' }] })).body;
  fj = (await api('POST', '/api/v1/gl/journals/' + fj.id + '/submit', { rev: fj.rev })).body;
  await asFm('/api/v1/approvals/requests/' + fj.approvalRequestId + '/approve', {});
  eq(await asFm('/api/v1/gl/journals/' + fj.id + '/post', { rev: (await api('GET', '/api/v1/gl/journals/' + fj.id)).body.rev }), 201, 'رصيد البنك اترحّل');
  const c1 = await api('POST', '/api/v1/client-collections', { customerId: 'cu1', collectionDate: '2027-02-10', amount: '500', method: 'شيك', refNo: 'E-500' }); eq(c1.status, 201, 'تحصيل بشيك');
  const c2 = await api('POST', '/api/v1/client-collections', { customerId: 'cu1', collectionDate: '2027-02-11', amount: '40', method: 'شيك', refNo: 'E-40' }); eq(c2.status, 201, 'تحصيل بشيك 2');
  eq((await api('POST', '/api/v1/supplier-payments', { supplierId: 's1', date: '2027-03-01', direction: 'pay', method: 'شيك', amount: '300', general: true, advance: true, treasuryId: bank.body.id, transferRef: 'E-OUT-300' })).status, 201, 'دفعة مقدمة لمورد بشيك');

  console.log('[الشيكات الواردة] من زرار صفحة الخزائن');
  await page.goto(url + '/app/accounting/treasury'); await page.waitForSelector('#banksTab-cheques', { timeout: 20000 });
  await page.click('#banksTab-cheques'); await page.waitForSelector('#chqPending-in .chq-pick', { timeout: 15000 });
  eq(await page.locator('#chqPending-in .chq-pick').count(), 2, 'شيكين تحت التحصيل');
  ok(/540/.test(await page.locator('#chqPending-in .chq-total').innerText()), 'إجمالي 540');
  await page.locator('#chqPending-in .chq-pick').nth(0).check(); await page.waitForSelector('#chqSave', { timeout: 10000 });
  await page.selectOption('#chqDepBank', bank.body.id); await page.fill('#chqDate', '2027-02-15'); await page.click('#chqDeposit');
  await page.waitForSelector('#chqPending-in .chq-deposited', { timeout: 15000 }); ok(true, 'الشيك اتسجّل «في البنك»');
  await page.locator('#chqPending-in .chq-pick').nth(0).check(); await page.waitForSelector('#chqSave', { timeout: 10000 });
  await page.selectOption('#chqOutcome', 'bounced'); await page.fill('#chqDate', '2027-02-20'); await page.click('#chqSave');
  await page.waitForSelector('#chqDone:has-text("CHQ-")', { timeout: 15000 }); ok(/CHQ-/.test(await page.innerText('#chqDone')), 'رقم الإشعار ظهر');
  await settle(500); eq(await page.locator('#chqPending-in .chq-pick').count(), 1, 'الشيك اللي ارتد خرج من البيان');

  console.log('[الشيكات الصادرة] اتحصّل من البنك');
  await page.waitForSelector('#chqPending-out .chq-pick', { timeout: 15000 });
  await page.locator('#chqPending-out .chq-pick').nth(0).check(); await page.selectOption('#chqTreasury', bank.body.id); await page.fill('#chqDate', '2027-03-10'); await page.click('#chqSave');
  await page.waitForSelector('#chqDone', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('#chqPending-out .chq-pick').length === 0, null, { timeout: 15000 });
  eq(await page.locator('#chqPending-out .chq-pick').count(), 0, 'مفيش صادر تحت الصرف');

  console.log('[الشيك المرتد] «تحصيل بديل» بيفتح سند القبض على نفس العميل');
  await page.click('#chqBounced .chq-recollect'); await page.waitForSelector('#cwParty:not([disabled])'); ok(/\/app\/receivables/.test(page.url()), 'جوه الذمم والمدفوعات', page.url());
  eq([await page.inputValue('#cwParty'), await page.inputValue('#cwMethod')], ['cu1', 'تحويل بنكي'], 'العميل متختار، والطريقة تحويل');
  await page.goto(url + '/app/accounting/treasury?tab=cheques');

  console.log('[الإشعارات] وإلغاء إشعار');
  await page.waitForSelector('#chqNotices tbody tr[data-notice]', { timeout: 15000 });
  eq(await page.locator('#chqNotices tbody tr[data-notice]').count(), 2, 'إشعارين');
  void answer(page, 'غلط تاريخ');
  await page.locator('#chqNotices .chq-cancel').nth(0).click(); await page.waitForSelector('#chqDone:has-text("اتلغى الإشعار")', { timeout: 15000 }); await settle(500);
  eq(await page.locator('#chqNotices .chq-cancel').count(), 1, 'واحد بس قابل للإلغاء بعد الإلغاء');
  const real = errors.filter((e) => !/Failed to load resource/.test(e)); ok(real.length === 0, 'مفيش أخطاء في الكونسول: ' + real.join(' | '));
  await browser.close(); summary();
})().catch((e) => { console.error(e); process.exit(1); });
