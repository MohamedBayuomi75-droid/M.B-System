import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 13م.3 (DEC-0156 م-3): إشعارات الخصم، والتقارير الدورية، وأرشيف الموردين، والاقتراحات — نفس حسبة الواجهة القديمة
 * (pages-quarterly.js / pages-reports.js / pages-archive.js / pages-categories.js) والقرارات ق-1..ق-4. كل البيانات مصطنعة.
 */
describe('13M.3 supplier extras', () => {
  let t: TestApp;
  let admin: string;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const inv = (id: string, set: Record<string, unknown>) => up('ledger.invoices', id, { supplierId: 'sx1', category: 'تكاليف', project: 'برج الاختبار', vat: 0, stampDuty: 0, ...set });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const r = await sync(t, admin, { changes: [
      up('ledger.suppliers', 'sx1', { name: 'مورد الحديد', taxId: '111-222-333', attachments: [{ id: 'a1', name: 'بطاقة.pdf', docType: 'tax_card', addedAt: '2027-01-05T10:00:00.000Z' }] }),
      up('ledger.suppliers', 'sx2', { name: 'مورد الأسمنت', taxId: '444-555-666' }),
      inv('i1', { invoiceNo: 'F-1', date: '2027-01-10', baseValue: 1000, withheld: 10, totalInvoice: 1000, netInvoice: 990 }),
      inv('i2', { invoiceNo: 'F-2', date: '2027-02-20', baseValue: 2000, vat: 280, withheld: 20, totalInvoice: 2280, netInvoice: 2260 }),
      inv('r1', { invoiceNo: 'R-1', date: '2027-02-25', isReturn: true, linkedInvoiceId: 'i2', baseValue: 500, withheld: 5, totalInvoice: 500, netInvoice: 495 }),
      inv('i3', { invoiceNo: 'F-3', date: '2027-04-02', baseValue: 300, withheld: 0, totalInvoice: 300, netInvoice: 300 }),
      inv('i4', { invoiceNo: 'F-4', date: '2027-03-01', baseValue: 700, withheld: 7, totalInvoice: 700, netInvoice: 693, cancelled: true }),
      inv('i5', { supplierId: 'sx2', invoiceNo: 'C-1', date: '2027-05-05', baseValue: 400, withheld: 4, totalInvoice: 400, netInvoice: 396, category: 'مصاريف', project: '' }),
      up('ledger.payments', 'px1', { supplierId: 'sx1', invoiceId: 'i1', amount: 990, date: '2027-01-20', method: 'تحويل', paymentNo: 1 }),
    ] });
    expect(r.status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('withholding notices: year/quarter, not returns/cancelled, amounts net of linked returns (ق-1)', async () => {
    const q1 = (await t.http().get('/api/v1/supplier-reports/withholding?year=2027&period=Q1').set(bearer(admin)).expect(200)).body;
    expect(q1.years).toContain(2027);
    expect(q1.rows.map((x: { id: string }) => x.id)).toEqual(['i1', 'i2']); // الأقدم أولاً، من غير المرتجع والملغية
    const i2 = q1.rows.find((x: { id: string }) => x.id === 'i2');
    expect(i2).toMatchObject({ noticeBase: 1500, noticeWithheld: 15, supplierName: 'مورد الحديد' });
    expect(q1.totals).toEqual({ count: 2, base: 2500, withheld: 25 });
    const all = (await t.http().get('/api/v1/supplier-reports/withholding?year=2027&period=ALL').set(bearer(admin)).expect(200)).body;
    expect(all.rows.map((x: { id: string }) => x.id)).toEqual(['i1', 'i2', 'i5']); // i3 مالهاش خصم
    const f = (await t.http().get(`/api/v1/supplier-reports/withholding?year=2027&period=ALL&from=2027-02-01&to=2027-12-31&q=${encodeURIComponent('الأسمنت')}`).set(bearer(admin)).expect(200)).body;
    expect(f.rows.map((x: { id: string }) => x.id)).toEqual(['i5']);
  });

  it('periodic report: totals like the legacy page (net signed by returns)', async () => {
    const q1 = (await t.http().get('/api/v1/supplier-reports/periodic?year=2027&period=Q1').set(bearer(admin)).expect(200)).body;
    expect(q1.rows.map((x: { id: string }) => x.id).sort()).toEqual(['i1', 'i2', 'i4', 'r1']); // الكل، حتى الملغية زي القديمة
    expect(q1.totals).toEqual({ count: 4, base: 4200, vat: 280, stamp: 0, withheld: 42, net: 990 + 2260 + 693 - 495 });
    const ret = (await t.http().get('/api/v1/supplier-reports/periodic?year=2027&period=ALL&kind=return').set(bearer(admin)).expect(200)).body;
    expect(ret.rows.map((x: { id: string }) => x.id)).toEqual(['r1']);
    expect((await t.http().get('/api/v1/supplier-reports/periodic?period=Q9').set(bearer(admin))).status).toBe(400);
  });

  it('archive: suppliers with folder counts, filters, and one supplier folder', async () => {
    const l = (await t.http().get('/api/v1/supplier-archive').set(bearer(admin)).expect(200)).body;
    const s1 = l.suppliers.find((x: { id: string }) => x.id === 'sx1');
    expect(s1.counts).toEqual({ papers: 1, invoices: 4, payments: 1, notices: 2, total: 8 }); // من غير الملغية
    expect(l.docTypes).toContain('بطاقة ضريبية');
    const hit = (await t.http().get(`/api/v1/supplier-archive?q=${encodeURIComponent('F-3')}`).set(bearer(admin)).expect(200)).body;
    expect(hit.suppliers.map((x: { id: string }) => x.id)).toEqual(['sx1']);
    expect(hit.suppliers[0].hints).toEqual(['فاتورة F-3']);
    expect((await t.http().get('/api/v1/supplier-archive?content=payments').set(bearer(admin)).expect(200)).body.suppliers.map((x: { id: string }) => x.id)).toEqual(['sx1']);
    const f = (await t.http().get('/api/v1/supplier-archive/sx1').set(bearer(admin)).expect(200)).body;
    expect(f.papers).toEqual([expect.objectContaining({ source: 'legacy', name: 'بطاقة.pdf', label: 'بطاقة ضريبية', kind: 'pdf' })]);
    expect(f.invoices).toHaveLength(4);
    expect(f.payments).toEqual([expect.objectContaining({ id: 'px1', invoiceNo: 'F-1', direction: 'pay', amount: 990 })]);
    expect(f.notices.map((x: { id: string; noticeWithheld: number }) => [x.id, x.noticeWithheld])).toEqual([['i1', 10], ['i2', 15]]);
    expect((await t.http().get('/api/v1/supplier-archive/nope').set(bearer(admin))).status).toBe(404);
  });

  it('suggestions: same doc keys as legacy; delete/rename touch the list only (ق-2); audited', async () => {
    let g = (await t.http().get('/api/v1/suggestions').set(bearer(admin)).expect(200)).body;
    expect(g.categories.find((c: { name: string }) => c.name === 'تكاليف')).toMatchObject({ count: 5, builtin: true });
    await t.http().post('/api/v1/suggestions/categories').set(bearer(admin)).send({ name: 'نقل' }).expect(201);
    await t.http().post('/api/v1/suggestions/projects').set(bearer(admin)).send({ name: 'مشروع جديد' }).expect(201);
    const docs = async (k: string) => (await t.ds.query(`SELECT data FROM docs WHERE key = $1`, [k]))[0]?.data ?? [];
    expect(await docs('ledger.customCategories')).toContain('نقل');

    // حذف تصنيف مستخدم: القايمة بس، والفواتير زي ما هي
    const del = await t.http().delete(`/api/v1/suggestions/categories?name=${encodeURIComponent('تكاليف')}`).set(bearer(admin)).expect(200);
    expect(del.body.usedCount).toBe(5);
    expect(await docs('ledger.hiddenSuggestions')).toContain('تكاليف');
    expect((await t.ds.query(`SELECT data FROM legacy_records WHERE collection = 'ledger.invoices' AND id = 'i1'`))[0].data.category).toBe('تكاليف');

    // تغيير اسم مشروع: القديم بيستخبى، والفواتير بالاسم القديم
    const rn = await t.http().patch('/api/v1/suggestions/projects').set(bearer(admin)).send({ from: 'برج الاختبار', to: 'برج النيل' }).expect(200);
    expect(rn.body.usedCount).toBe(5);
    g = (await t.http().get('/api/v1/suggestions').set(bearer(admin)).expect(200)).body;
    expect(g.projects.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(['برج النيل', 'مشروع جديد']));
    expect(g.projects.map((p: { name: string }) => p.name)).not.toContain('برج الاختبار');
    expect((await t.ds.query(`SELECT data FROM legacy_records WHERE collection = 'ledger.invoices' AND id = 'i1'`))[0].data.project).toBe('برج الاختبار');

    // أصناف المورد: محفوظ + من الفواتير، والأكواد بتتضاف للقوايم العامة
    await sync(t, admin, { changes: [inv('i6', { invoiceNo: 'F-6', date: '2027-06-01', baseValue: 10, withheld: 0, totalInvoice: 10, netInvoice: 10, description: 'حديد 12\nحديد 16', supplierItemCode: 'S12\nS16' })] });
    const it = (await t.http().post('/api/v1/suggestions/items').set(bearer(admin)).send({ supplierId: 'sx1', desc: 'سلك رباط', supplierCode: 'W1', unitPrice: '15.5' }).expect(201)).body;
    expect(it.id).toMatch(/^li_/);
    expect(await docs('ledger.customSupplierItemCodes')).toContain('W1');
    let items = (await t.http().get('/api/v1/suggestions?supplierId=sx1').set(bearer(admin)).expect(200)).body.items;
    expect(items.map((x: { desc: string; source: string }) => [x.desc, x.source])).toEqual(expect.arrayContaining([['سلك رباط', 'saved'], ['حديد 12', 'invoices'], ['حديد 16', 'invoices']]));
    await t.http().patch(`/api/v1/suggestions/items/${it.id}`).set(bearer(admin)).send({ supplierId: 'sx1', desc: 'سلك رباط مجلفن', supplierCode: 'W1' }).expect(200);
    items = (await t.http().get('/api/v1/suggestions?supplierId=sx1').set(bearer(admin)).expect(200)).body.items;
    expect(items.filter((x: { source: string }) => x.source === 'saved').map((x: { desc: string }) => x.desc)).toEqual(['سلك رباط مجلفن']);
    await t.http().delete(`/api/v1/suggestions/items/${it.id}`).set(bearer(admin)).expect(200);
    expect((await t.http().delete(`/api/v1/suggestions/items/${it.id}`).set(bearer(admin))).status).toBe(404);
    expect((await t.http().post('/api/v1/suggestions/items').set(bearer(admin)).send({ supplierId: 'sx1' })).status).toBe(400);
    expect((await t.http().post('/api/v1/suggestions/items').set(bearer(admin)).send({ supplierId: 'nope', desc: 'x' })).status).toBe(400);

    const audit = await t.ds.query(`SELECT count(*)::int AS n FROM changes WHERE collection = '$doc' AND record_id IN ('ledger.customCategories', 'ledger.hiddenSuggestions', 'ledger.customProjects', 'ledger.customLinkedItems')`);
    expect(audit[0].n).toBeGreaterThanOrEqual(5);
  });

  it('permissions: view per page, writes need ledger.categories add/edit/delete', async () => {
    const viewer = (await newUser(t, admin, 'sx_viewer', 'viewer')).token;
    await t.http().get('/api/v1/suggestions').set(bearer(viewer)).expect(200);
    expect((await t.http().post('/api/v1/suggestions/categories').set(bearer(viewer)).send({ name: 'ممنوع' })).status).toBe(403);
    expect((await t.http().delete(`/api/v1/suggestions/projects?name=${encodeURIComponent('برج النيل')}`).set(bearer(viewer))).status).toBe(403);
    const none = (await newUser(t, admin, 'sx_none', 'custom')).token;
    for (const p of ['/api/v1/supplier-reports/withholding', '/api/v1/supplier-reports/periodic', '/api/v1/supplier-archive', '/api/v1/supplier-archive/sx1', '/api/v1/suggestions']) {
      expect((await t.http().get(p).set(bearer(none))).status).toBe(403);
    }
  });
});
