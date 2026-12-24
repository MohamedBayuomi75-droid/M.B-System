// أدوات مشتركة لصفحات العملاء (13م.7أ): مرفقات + Excel + طباعة.
// (قديم:) أرشيف العملاء + تقارير الحسابات (13م.6ح، DEC-0156 م-4/م-5): رفع مرفق على مستند عميل، تجميعه في الأرشيف بفلاتره وتنزيله، وتقرير ربحية المشاريع بـ Money. بيانات تجريبية بس.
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

  console.log('[13م.7أ] مرفقات من صفحة العقود');
  await page.goto(url + '/app/client-contracts'); await page.waitForSelector('.btn-doc-attach', { timeout: 20000 }); await settle(300);
  await page.click('.btn-doc-attach'); await page.waitForSelector('.doc-attach-modal #attUpload', { state: 'attached' });
  await page.setInputFiles('#attUpload', { name: 'contract-signed.png', mimeType: 'image/png', buffer: png() });
  await page.waitForFunction(() => document.querySelector('#attList')?.innerText.includes('contract-signed.png'), null, { timeout: 15000 }).catch(() => {});
  ok((await page.innerText('#attList')).includes('contract-signed.png'), 'المرفق اتسجل من صفحة العقود');

  console.log('[13م.7أ] تصدير Excel وطباعة');
  const pages = ['client-contracts', 'client-accounts', 'client-reports', 'accounts-reports', 'client-archive'];
  for (const p of pages) {
    await page.goto(url + '/app/' + p); await page.waitForSelector('.pt-xlsx', { timeout: 20000 }); await settle(500);
    ok((await page.$('.pt-print')) !== null, 'زر الطباعة في ' + p);
    if (await page.isEnabled('.pt-xlsx')) {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('.pt-xlsx')]);
      console.log('   file:', dl.suggestedFilename()); ok(dl.suggestedFilename().length > 0, 'تنزيل xlsx من ' + p);
    } else console.log('  (زر Excel معطّل: مفيش صفوف في ' + p + ')');
  }
  await page.goto(url + '/app/client-contracts'); await page.waitForSelector('.pt-xlsx'); await settle(400);
  eq(await page.isEnabled('.pt-xlsx'), true, 'Excel شغال في العقود (فيه عقد)');

  await browser.close();
  summary(errors);
})().catch((e) => { console.error(e); process.exit(1); });
