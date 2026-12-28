// أرشيف العملاء + تقارير الحسابات (13م.6ح، DEC-0156 م-4/م-5): رفع مرفق على مستند عميل، تجميعه في الأرشيف بفلاتره وتنزيله، وتقرير ربحية المشاريع بـ Money. بيانات تجريبية بس.
// التشغيل: node tests-web/client-archive-e2e.js (build للسيرفر والواجهة + PostgreSQL).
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
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  const settle = (ms = 400) => page.waitForTimeout(ms);
  let adminTok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) adminTok = h.slice(7); });
  const api = (m, u, body, tok) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1', 'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2, 14) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok || adminTok]);
  const up = (collection, id, set) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const digits = (s) => s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٬,]/g, '').replace(/٫/g, '.').replace(/[؜‎‏]/g, '').replace(/−/g, '-');
  const num = async (sel) => digits((await page.innerText(sel)).trim());

  eq((await api('POST', '/api/sync', { changes: [up('clients.customers', 'cu1', { name: 'عميل تجريبي' }), up('projects', 'pA', { name: 'مشروع ألف', status: 'active' })] })).status, 200, 'بيانات مصطنعة');
  const ct = await api('POST', '/api/v1/client-contracts', { customerId: 'cu1', projectId: 'pA', title: 'عقد تجريبي', originalValue: '1000000', retentionPct: '10' }); eq(ct.status, 201, 'عقد');

  console.log('[13م.6ح] الأرشيف: رفع وتجميع وتنزيل');
  await page.goto(url + '/app/client-archive'); await page.waitForSelector('#caTable', { timeout: 20000 }); await settle(300);
  eq(await num('#caTotal'), '0', 'مفيش مرفقات في الأول');
  await page.selectOption('#caUpType', 'client-contracts'); await page.selectOption('#caUpDoc', ct.body.id); await page.waitForSelector('#attUpload', { state: 'attached' });
  await page.setInputFiles('#attUpload', { name: 'contract-signed.png', mimeType: 'image/png', buffer: png() }); await page.locator('#attList', { hasText: 'contract-signed.png' }).waitFor({ timeout: 20000 });
  ok((await page.innerText('#attList')).includes('contract-signed.png'), 'المرفق ظهر في لوحة المستند');
  await page.click('#caClear'); await settle(700);
  eq(await num('#caTotal'), '1', 'الأرشيف عدّ المرفق'); eq((await page.$$('#caTable tbody tr[data-att]')).length, 1, 'صف واحد');
  ok((await page.innerText('#caTable')).includes('contract-signed.png') && (await page.innerText('#caTable')).includes('عقد'), 'اسم الملف ونوع المستند');
  await page.selectOption('#caType', 'ضمان'); await settle(600);
  eq((await page.$$('#caTable tbody tr[data-att]')).length, 0, 'فلتر النوع بيخفي غير المطابق');
  await page.selectOption('#caType', ''); await page.fill('#caSearch', 'signed'); await settle(700);
  eq((await page.$$('#caTable tbody tr[data-att]')).length, 1, 'البحث بالاسم');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.click('.btn-ca-dl')]);
  eq(dl.suggestedFilename(), 'contract-signed.png', 'التنزيل بنفس اسم الملف');

  console.log('[13م.6ح] تقارير الحسابات');
  await page.goto(url + '/app/accounts-reports'); await page.waitForSelector('#arTable', { timeout: 20000 }); await settle(400);
  eq(await num('#arContracts'), '1000000.00', 'قيمة العقود'); eq(await num('#arCertified'), '0.00', 'مفيش مستخلصات معتمدة'); eq(await num('#arOutstanding'), '0.00', 'المتبقي');
  ok((await page.$('#arMargin')) !== null, 'المدير بيشوف التكلفة والهامش');
  eq((await page.$$('#arTable tbody tr[data-proj]')).length, 1, 'مشروع واحد');
  ok((await page.$$('#arLinks a')).length >= 6, 'روابط باقي التقارير');

  console.log('[13م.6ح] صلاحيات');
  const cu = await api('POST', '/api/users', { username: 'ar_c', password: 'Data#User#2026', name: 'مخصص', role: 'custom', pages: [{ page: 'accounts.reports', view: true, add: false, edit: false, delete: false }] }); eq(cu.status, 201, 'مستخدم تقارير بدون تكاليف');
  const rctx = await browser.newContext();
  const lg = await rctx.request.post(url + '/api/auth/login', { data: { username: 'ar_c', password: 'Data#User#2026' } });
  const H = { Authorization: 'Bearer ' + (await lg.json()).accessToken };
  const rep = await (await rctx.request.get(url + '/api/v1/accounts-reports/summary', { headers: H })).json();
  eq(rep.costAvailable, false, 'من غير صلاحية التكاليف مفيش تكلفة'); eq(rep.rows[0].margin, null, 'ولا هامش');
  eq((await rctx.request.get(url + '/api/v1/client-archive', { headers: H })).status(), 403, 'الأرشيف 403 من غير صلاحية');
  await rctx.close();

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
