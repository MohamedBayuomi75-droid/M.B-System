import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.8أ — تكلفة المخزون (متوسط متحرك 6 خانات)، التقييم، الجرد. كل البيانات بيانات اختبار. */
describe('inventory costing & stocktake', () => {
  let t: TestApp;
  let admin: string;
  let keeper: { id: string; token: string };
  let viewer: { id: string; token: string };
  let mgr: { id: string; token: string };
  let k = 0;
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set({ 'idempotency-key': `inv-${Date.now()}-${++k}` }).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const I = '/api/v1/inventory';
  const item = async (id: string) => (await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.items' AND id=$1`, [id]))[0].data;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    keeper = await newUser(t, admin, 'inv_keeper', 'warehouse');
    viewer = await newUser(t, admin, 'inv_viewer', 'viewer');
    mgr = await newUser(t, admin, 'inv_mgr', 'viewer');
    await sync(t, admin, { changes: [
      { collection: 'warehouses.items', id: 'ic1', op: 'upsert', baseRev: 0, set: { id: 'ic1', name: 'صنف تكلفة' } },
      { collection: 'warehouses.items', id: 'ic2', op: 'upsert', baseRev: 0, set: { id: 'ic2', name: 'صنف تاني' } },
      { collection: 'warehouses.locations', id: 'IL1', op: 'upsert', baseRev: 0, set: { id: 'IL1', name: 'مخزن أ' } },
    ] });
  });
  afterAll(async () => t?.close());

  it('receipt from a supplier invoice: lines carry quantity and price, cannot exceed the invoice, and the invoice number resolves to its record', async () => {
    await sync(t, admin, { changes: [
      { collection: 'warehouses.locations', id: 'IL9', op: 'upsert', baseRev: 0, set: { id: 'IL9', name: 'مخزن الفواتير' } },
      { collection: 'warehouses.items', id: 'fi1', op: 'upsert', baseRev: 0, set: { id: 'fi1', name: 'حديد تجريبي', code: 'FE-1' } },
      { collection: 'warehouses.items', id: 'fi2', op: 'upsert', baseRev: 0, set: { id: 'fi2', name: 'أسمنت تجريبي', code: 'CM-1' } },
      { collection: 'ledger.invoices', id: 'vi1', op: 'upsert', baseRev: 0, set: { id: 'vi1', supplierId: 'vs1', invoiceNo: 'VI-1', date: '2027-03-01', isReturn: false, description: 'حديد\nأسمنت', internalCode: 'FE-1\nCM-1', quantity: '10\n5', unitPrice: '20.5\n100.123456' } },
      { collection: 'ledger.invoices', id: 'vi2', op: 'upsert', baseRev: 0, set: { id: 'vi2', supplierId: 'vs1', invoiceNo: 'VI-2', date: '2027-03-02', isReturn: true, description: 'مرتجع', quantity: '1', unitPrice: '5' } },
      { collection: 'ledger.suppliers', id: 'vs1', op: 'upsert', baseRev: 0, set: { id: 'vs1', name: 'مورد تجريبي' } },
    ] });
    expect((await api(viewer.token).post(`${I}/receipts/from-invoice`, { invoiceId: 'vi1', locationId: 'IL9', lines: [] })).status).toBe(403);
    const info = await api(keeper.token).get(`${I}/invoice-lines/vi1`);
    expect(info.status).toBe(200);
    expect(info.body.lines.map((l: { index: number; qty: string; unitPrice: string; remaining: string; suggestedItemId: string }) => [l.index, l.qty, l.unitPrice, l.remaining, l.suggestedItemId]))
      .toEqual([[0, '10.00000', '20.500000', '10.00000', 'fi1'], [1, '5.00000', '100.123456', '5.00000', 'fi2']]);
    expect((await api(keeper.token).get(`${I}/invoice-lines/nope`)).status).toBe(404);
    expect((await api(keeper.token).post(`${I}/receipts/from-invoice`, { invoiceId: 'vi2', locationId: 'IL9', lines: [{ index: 0, itemId: 'fi1' }] })).status).toBe(409);
    const ok = await api(keeper.token).post(`${I}/receipts/from-invoice`, { invoiceId: 'vi1', locationId: 'IL9', date: '2027-03-03', lines: [{ index: 0, itemId: 'fi1' }, { index: 1, itemId: 'fi2', qty: '2' }] });
    expect(ok.status).toBe(201);
    const mv = await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.movements' AND data->>'supplierInvoiceId'='vi1' ORDER BY data->>'itemId'`);
    expect(mv.map((m: { data: Record<string, unknown> }) => [m.data.itemId, String(m.data.qty), String(m.data.unitCost), m.data.type, m.data.invoiceLine])).toEqual([['fi1', '10', '20.5', 'in', 0], ['fi2', '2', '100.123456', 'in', 1]]);
    // الباقي من الفاتورة بعد الاستلام
    expect((await api(keeper.token).get(`${I}/invoice-lines/vi1`)).body.lines.map((l: { remaining: string }) => l.remaining)).toEqual(['0.00000', '3.00000']);
    expect((await api(keeper.token).post(`${I}/receipts/from-invoice`, { invoiceId: 'vi1', locationId: 'IL9', lines: [{ index: 0, itemId: 'fi1' }] })).status).toBe(409);
    expect((await api(keeper.token).post(`${I}/receipts/from-invoice`, { invoiceId: 'vi1', locationId: 'IL9', lines: [{ index: 1, itemId: 'fi2', qty: '4' }] })).status).toBe(409);
    expect((await api(keeper.token).post(`${I}/receipts/from-invoice`, { invoiceId: 'vi1', locationId: 'IL9', lines: [{ index: 1, itemId: 'fi2', qty: '3' }] })).status).toBe(201);
    // فاتورة ليها بنود: الاستلام اليدوي المربوط بيها مرفوض (كان بيعدّي كمية الفاتورة)
    const manual = await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic2', locationId: 'IL9', qty: '1', unitCost: '1', supplierInvoiceId: 'VI-1' });
    expect([manual.status, manual.body.code]).toEqual([409, 'RECEIVE_BY_LINE']);
    // فاتورة من غير بنود: رقمها بيتحوّل لمعرّفها، وقيمة المستلم ماتعدّيش قيمتها
    await sync(t, admin, { changes: [{ collection: 'ledger.invoices', id: 'vi3', op: 'upsert', baseRev: 0, set: { id: 'vi3', supplierId: 'vs1', invoiceNo: 'VI-3', date: '2027-03-04', isReturn: false, totalInvoice: 100 } }] });
    const byNo = await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic2', locationId: 'IL9', qty: '6', unitCost: '10', supplierInvoiceId: 'VI-3' });
    expect(byNo.status).toBe(201);
    expect((await t.ds.query(`SELECT data->>'supplierInvoiceId' AS s FROM legacy_records WHERE collection='warehouses.movements' AND id=$1`, [byNo.body.id]))[0].s).toBe('vi3');
    const over = await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic2', locationId: 'IL9', qty: '5', unitCost: '10', supplierInvoiceId: 'vi3' });
    expect([over.status, over.body.code]).toEqual([409, 'OVER_RECEIPT']);
    expect((await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic2', locationId: 'IL9', qty: '4', unitCost: '10', supplierInvoiceId: 'vi3' })).status).toBe(201);
    expect((await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic2', locationId: 'IL9', qty: '1', unitCost: '1', supplierInvoiceId: 'vi2' })).body.code).toBe('INVOICE_NOT_RECEIVABLE');
    expect((await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic2', locationId: 'IL9', qty: '1', unitCost: '1', supplierInvoiceId: 'no-such' })).status).toBe(400);
  });

  it('a received supplier invoice cannot change supplier, received price or go below what was received', async () => {
    await sync(t, admin, { changes: [{ collection: 'ledger.suppliers', id: 'vs2', op: 'upsert', baseRev: 0, set: { id: 'vs2', name: 'مورد تاني' } }] });
    const P = '/api/v1/supplier-invoices';
    const patch = async (id: string, body: object) => {
      const rev = (await api(admin).get(`${P}/${id}`)).body.rev;
      return t.http().patch(`${P}/${id}`).set(bearer(admin)).send({ rev, isReturn: false, supplierId: 'vs1', ...body });
    };
    const vi1 = { invoiceNo: 'VI-1', date: '2027-03-01', baseValue: '705.617280', description: 'حديد\nأسمنت', internalCode: 'FE-1\nCM-1', quantity: '10\n5', unitPrice: '20.5\n100.123456' };
    for (const change of [{ supplierId: 'vs2' }, { unitPrice: '21\n100.123456' }, { quantity: '10\n4' }, { internalCode: 'CM-1\nFE-1' }]) {
      const r = await patch('vi1', { ...vi1, ...change });
      expect([change, r.status, r.body.code]).toEqual([change, 409, 'INVOICE_RECEIVED']);
    }
    expect((await patch('vi1', { ...vi1, quantity: '12\n5', notes: 'زيادة الكمية مسموحة' })).status).toBe(200);
    const low = await patch('vi3', { invoiceNo: 'VI-3', date: '2027-03-04', baseValue: '50' });
    expect([low.status, low.body.code]).toEqual([409, 'INVOICE_RECEIVED']);
  });

  it('supplier return takes received goods out of the warehouse, never more than received, and not as project consumption', async () => {
    const line = { supplierId: 'vs1', date: '2027-03-10', isReturn: true, linkedInvoiceId: 'vi1', invoiceNo: 'VR-1', baseValue: '61.5', project: 'م مرتجع', description: 'حديد', quantity: '3', unitPrice: '20.5' };
    const ret = await api(admin).post('/api/v1/supplier-invoices', line);
    expect(ret.status).toBe(201);
    const R = `${I}/supplier-returns`;
    const send = (b: object) => api(keeper.token).post(R, { returnId: ret.body.id, itemId: 'fi1', locationId: 'IL9', qty: '3', ...b });
    expect((await api(viewer.token).post(R, {})).status).toBe(403);
    expect((await send({ returnId: 'vi1' })).body.code).toBe('NOT_A_LINKED_RETURN');
    expect((await send({ itemId: 'ic1' })).body.code).toBe('OVER_RETURN');
    expect((await send({ qty: '11' })).body.code).toBe('OVER_RETURN');
    expect((await send({ qty: '4' })).body.code).toBe('OVER_RETURN'); // أكتر من قيمة مستند المرتجع
    const ok = await send({});
    expect(ok.status).toBe(201);
    const mv = (await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.movements' AND id=$1`, [ok.body.id]))[0].data;
    expect([mv.type, mv.supplierReturnId, mv.supplierInvoiceId, String(mv.invoicePrice), mv.project ?? null]).toEqual(['out', ret.body.id, 'vi1', '20.5', null]);
    expect((await send({ qty: '1' })).body.code).toBe('OVER_RETURN');
  });

  it('raw-material conversion: inputs leave at FIFO cost and the product enters at their total cost, all or nothing', async () => {
    await sync(t, admin, { changes: [
      { collection: 'warehouses.locations', id: 'CL1', op: 'upsert', baseRev: 0, set: { id: 'CL1', name: 'مخزن التحويل' } },
      { collection: 'warehouses.locations', id: 'CL2', op: 'upsert', baseRev: 0, set: { id: 'CL2', name: 'مخزن المنتج' } },
      { collection: 'warehouses.items', id: 'cva', op: 'upsert', baseRev: 0, set: { id: 'cva', name: 'خامة أ' } },
      { collection: 'warehouses.items', id: 'cvb', op: 'upsert', baseRev: 0, set: { id: 'cvb', name: 'خامة ب' } },
      { collection: 'warehouses.items', id: 'cvp', op: 'upsert', baseRev: 0, set: { id: 'cvp', name: 'منتج' } },
    ] });
    expect((await api(keeper.token).post(`${I}/receipts`, { itemId: 'cva', locationId: 'CL1', qty: '10', unitCost: '5' })).status).toBe(201);
    expect((await api(keeper.token).post(`${I}/receipts`, { itemId: 'cvb', locationId: 'CL1', qty: '4', unitCost: '12.5' })).status).toBe(201);
    const C = `${I}/conversions`;
    const body = { locationId: 'CL1', toLocationId: 'CL2', outputItemId: 'cvp', outputQty: '3', date: '2027-04-01', inputs: [{ itemId: 'cva', qty: '4' }, { itemId: 'cvb', qty: '2' }] };
    expect((await api(viewer.token).post(C, body)).status).toBe(403);
    // مرفوضات من غير أي أثر
    expect((await api(keeper.token).post(C, { ...body, inputs: [{ itemId: 'cva', qty: '100' }] })).status).toBe(409);
    expect((await api(keeper.token).post(C, { ...body, inputs: [{ itemId: 'cva', qty: '1' }, { itemId: 'cva', qty: '1' }] })).status).toBe(400);
    expect((await api(keeper.token).post(C, { ...body, inputs: [{ itemId: 'cvp', qty: '1' }] })).status).toBe(400);
    expect((await api(keeper.token).post(C, { ...body, inputs: [] })).status).toBe(400);
    const bal = async (item: string, loc: string) => String((await t.ds.query(`SELECT coalesce(sum(CASE WHEN data->>'type' IN ('in','adjust_in') THEN (data->>'qty')::numeric ELSE -(data->>'qty')::numeric END),0) AS q FROM legacy_records WHERE collection='warehouses.movements' AND data->>'itemId'=$1 AND data->>'locationId'=$2`, [item, loc]))[0].q);
    expect([await bal('cva', 'CL1'), await bal('cvp', 'CL2')]).toEqual(['10', '0']);
    const ok = await api(keeper.token).post(C, body);
    expect(ok.status).toBe(201);
    // 4×5 + 2×12.5 = 45 ← 3 وحدات = 15 للوحدة
    expect(ok.body).toMatchObject({ totalCost: '45.000000', unitCost: '15.000000' });
    expect([await bal('cva', 'CL1'), await bal('cvb', 'CL1'), await bal('cvp', 'CL2')]).toEqual(['6', '2', '3']);
    const mv = await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.movements' AND data->>'conversionId'=$1 ORDER BY data->>'type', data->>'itemId'`, [ok.body.id]);
    expect(mv.map((m: { data: Record<string, unknown> }) => [m.data.type, m.data.itemId, String(m.data.qty), String(m.data.unitCost)])).toEqual([['in', 'cvp', '3', '15'], ['out', 'cva', '4', '5'], ['out', 'cvb', '2', '12.5']]);
    expect(String((await item('cvp')).avgCost)).toBe('15');
    expect((await api(keeper.token).get(`${I}/conversions`)).body.rows.length).toBe(1);
  });

  it('warehouse journals: purchases, transfers, conversions and one item with running balance', async () => {
    await sync(t, admin, { changes: [
      { collection: 'warehouses.locations', id: 'JL1', op: 'upsert', baseRev: 0, set: { id: 'JL1', name: 'مخزن ي1' } },
      { collection: 'warehouses.locations', id: 'JL2', op: 'upsert', baseRev: 0, set: { id: 'JL2', name: 'مخزن ي2' } },
      { collection: 'warehouses.items', id: 'ja', op: 'upsert', baseRev: 0, set: { id: 'ja', name: 'صنف ي أ', code: 'JA' } },
      { collection: 'warehouses.items', id: 'jb', op: 'upsert', baseRev: 0, set: { id: 'jb', name: 'صنف ي ب', code: 'JB' } },
    ] });
    const rc = (b: object) => api(keeper.token).post(`${I}/receipts`, { locationId: 'JL1', ...b });
    expect((await rc({ itemId: 'ja', qty: '10', unitCost: '5', date: '2027-05-01' })).status).toBe(201);
    expect((await rc({ itemId: 'jb', qty: '2', unitCost: '100', date: '2027-05-03' })).status).toBe(201);
    expect((await api(admin).post('/api/v1/warehouses/transfers', { itemId: 'ja', fromLocationId: 'JL1', toLocationId: 'JL2', qty: '3', date: '2027-05-04' })).status).toBeLessThan(300);
    expect((await api(keeper.token).post(`${I}/conversions`, { locationId: 'JL1', outputItemId: 'jb', outputQty: '1', date: '2027-05-05', inputs: [{ itemId: 'ja', qty: '2' }] })).status).toBe(201);
    const J = (q: string) => api(viewer.token).get(`${I}/journals?${q}`);
    expect((await J('kind=bogus')).status).toBe(400);
    expect((await J('kind=item')).status).toBe(400); // لازم صنف
    const pur = await J('kind=purchases&from=2027-05-01&to=2027-05-31&locationId=JL1');
    expect(pur.status).toBe(200);
    expect(pur.body.rows.map((r: { code: string; qty: string; value: string }) => [r.code, r.qty, r.value])).toEqual([['JA', '10.00000', '50.000000'], ['JB', '2.00000', '200.000000']]);
    expect(pur.body.totals.value).toBe('250.000000');
    const tr = await J('kind=transfers&from=2027-05-01&to=2027-05-31');
    expect(tr.body.rows.map((r: { code: string; qty: string; fromName: string; toName: string }) => [r.code, r.qty, r.fromName, r.toName])).toEqual([['JA', '3.00000', 'مخزن ي1', 'مخزن ي2']]);
    const cv = await J('kind=conversions&from=2027-05-01&to=2027-05-31');
    expect(cv.body.rows.length).toBe(1);
    expect(cv.body.rows[0]).toMatchObject({ outputName: 'صنف ي ب', qty: '1.00000', unitCost: '10.000000' });
    // حركة صنف: رصيد جاري بعد أول المدة (ja: +10 في 1/5، −3 تحويل من JL1 في 4/5، −2 تحويل خامات في 5/5)
    const it = await J('kind=item&itemId=ja&locationId=JL1&from=2027-05-04&to=2027-05-31');
    expect(it.body.opening).toBe('10.00000');
    expect(it.body.rows.map((r: { date: string; type: string; qty: string; balance: string }) => [r.date, r.type, r.qty, r.balance])).toEqual([['2027-05-04', 'تحويل', '-3.00000', '7.00000'], ['2027-05-05', 'صرف', '-2.00000', '5.00000']]);
    expect(it.body.closing).toBe('5.00000');
    // إجماليات التحويل: لكل صنف ناتج ولكل خام اتصرف
    expect(cv.body.byOutput).toEqual([{ id: 'jb', name: 'صنف ي ب', qty: '1.00000', value: '10.000000', count: 1 }]);
    expect(cv.body.byInput).toEqual([{ id: 'ja', name: 'صنف ي أ', qty: '2.00000', value: '10.000000', count: 1 }]);
    expect(cv.body.totals).toMatchObject({ count: 1, outputValue: '10.000000', inputValue: '10.000000' });
    // حركة الأصناف مجمّعة (كل المخازن: التحويل صافيه صفر)
    const agg = await J('kind=items&from=2027-05-01&to=2027-05-31');
    const mine = agg.body.rows.filter((r: { code: string }) => ['JA', 'JB'].includes(r.code)).map((r: { code: string; opening: string; in: string; out: string; transfer: string; closing: string }) => [r.code, r.opening, r.in, r.out, r.transfer, r.closing]);
    expect(mine).toEqual([['JA', '0.00000', '10.00000', '2.00000', '3.00000', '8.00000'], ['JB', '0.00000', '3.00000', '0.00000', '0.00000', '3.00000']]);
    // طبقات التكلفة: الباقي من الوارد (5 في JL1 و3 اتحولوا لـ JL2 بنفس التكلفة والتاريخ)
    const L = (q: string) => api(viewer.token).get(`${I}/layers?${q}`);
    expect((await L('')).status).toBe(400);
    expect((await L('itemId=nope')).status).toBe(404);
    expect((await L('itemId=ja&locationId=nope')).body.code).toBe('UNKNOWN_LOCATION');
    expect((await L('itemId=ja&asOf=2999-01-01')).body.code).toBe('FUTURE_DATE');
    const ly = await L('itemId=ja');
    expect(ly.status).toBe(200);
    expect(ly.body.rows.map((r: { date: string; locationName: string; qty: string; unitCost: string; value: string }) => [r.date, r.locationName, r.qty, r.unitCost, r.value]))
      .toEqual([['2027-05-01', 'مخزن ي1', '5.00000', '5.000000', '25.000000'], ['2027-05-01', 'مخزن ي2', '3.00000', '5.000000', '15.000000']]);
    expect(ly.body.totals).toEqual({ qty: '8.00000', value: '40.000000', layers: 2, avgCost: '5.000000' });
    expect((await L('itemId=ja&locationId=JL2')).body.rows.length).toBe(1);
    expect((await L('itemId=ja&asOf=2026-01-01')).body.rows).toEqual([]); // قبل أي وارد
    expect((await api(keeper.token).get(`${I}/layers?itemId=ja`)).status).toBe(200);
  });

  it('multi-item transfer: one document, all-or-nothing, no negative stock, layers move with their cost', async () => {
    await sync(t, admin, { changes: [
      { collection: 'warehouses.locations', id: 'TL1', op: 'upsert', baseRev: 0, set: { id: 'TL1', name: 'مخزن ت1' } },
      { collection: 'warehouses.locations', id: 'TL2', op: 'upsert', baseRev: 0, set: { id: 'TL2', name: 'مخزن ت2' } },
      { collection: 'warehouses.items', id: 'ta', op: 'upsert', baseRev: 0, set: { id: 'ta', name: 'صنف ت أ', code: 'TA' } },
      { collection: 'warehouses.items', id: 'tb', op: 'upsert', baseRev: 0, set: { id: 'tb', name: 'صنف ت ب', code: 'TB' } },
    ] });
    const rc = (b: object) => api(keeper.token).post(`${I}/receipts`, { locationId: 'TL1', ...b });
    expect((await rc({ itemId: 'ta', qty: '4', unitCost: '10', date: '2027-06-01' })).status).toBe(201);
    expect((await rc({ itemId: 'ta', qty: '6', unitCost: '12', date: '2027-06-02' })).status).toBe(201);
    expect((await rc({ itemId: 'tb', qty: '5', unitCost: '3', date: '2027-06-03' })).status).toBe(201);
    const T = `${I}/transfers`;
    const doc = { fromLocationId: 'TL1', toLocationId: 'TL2', date: '2027-06-04', notes: 'تحويل أصناف (اختبار)', lines: [{ itemId: 'ta', qty: '5' }, { itemId: 'tb', qty: '2' }] };
    expect((await api(viewer.token).post(T, doc)).status).toBe(403);
    expect((await api(keeper.token).post(T, { ...doc, toLocationId: 'TL1' })).body.code).toBe('BAD_TRANSFER');
    expect((await api(keeper.token).post(T, { ...doc, toLocationId: 'nope' })).body.code).toBe('UNKNOWN_LOCATION');
    expect((await api(keeper.token).post(T, { ...doc, lines: [] })).body.code).toBe('NO_LINES');
    expect((await api(keeper.token).post(T, { ...doc, lines: [{ itemId: 'ta', qty: '1' }, { itemId: 'ta', qty: '1' }] })).body.code).toBe('DUP_ITEM');
    expect((await api(keeper.token).post(T, { ...doc, lines: [{ itemId: 'nope', qty: '1' }] })).body.code).toBe('UNKNOWN_ITEM');
    expect((await api(keeper.token).post(T, { ...doc, lines: [{ itemId: 'ta', qty: '0' }] })).body.code).toBe('BAD_QTY');
    // السطر التاني أكتر من الرصيد: مفيش ولا سطر يتنفّذ (كله أو لا شيء)
    const over = await api(keeper.token).post(T, { ...doc, lines: [{ itemId: 'ta', qty: '1' }, { itemId: 'tb', qty: '99' }] });
    expect(over.status).toBe(409);
    const L = (q: string) => api(viewer.token).get(`${I}/layers?${q}`);
    expect((await L('itemId=ta&locationId=TL2')).body.rows).toEqual([]);
    expect((await L('itemId=ta&locationId=TL1')).body.totals.qty).toBe('10.00000');
    const ok = await api(keeper.token).post(T, doc);
    expect(ok.status).toBe(201);
    expect(ok.body.count).toBe(2);
    expect(ok.body.movements.length).toBe(2);
    // الطبقات بتنتقل: الأقدم الأول (4 @10 + 1 @12 راحوا TL2)، والباقي 5 @12 في TL1
    expect((await L('itemId=ta&locationId=TL2')).body.rows.map((r: { date: string; qty: string; unitCost: string }) => [r.date, r.qty, r.unitCost])).toEqual([['2027-06-01', '4.00000', '10.000000'], ['2027-06-02', '1.00000', '12.000000']]);
    expect((await L('itemId=ta&locationId=TL1')).body.rows.map((r: { date: string; qty: string; unitCost: string }) => [r.date, r.qty, r.unitCost])).toEqual([['2027-06-02', '5.00000', '12.000000']]);
    expect((await L('itemId=ta')).body.totals).toMatchObject({ qty: '10.00000', value: '112.000000' }); // التحويل ماغيّرش القيمة الكلية
    // ظهرت في يومية التحويلات برقم المستند الواحد
    const tr = await api(viewer.token).get(`${I}/journals?kind=transfers&from=2027-06-04&to=2027-06-04`);
    expect(tr.body.rows.map((r: { code: string; qty: string; toName: string }) => [r.code, r.qty, r.toName])).toEqual([['TA', '5.00000', 'مخزن ت2'], ['TB', '2.00000', 'مخزن ت2']]);
    // ما ينفعش تحويل تاني يعدّي الباقي
    expect((await api(keeper.token).post(T, { ...doc, lines: [{ itemId: 'ta', qty: '5.00001' }] })).status).toBe(409);
  });

  it('403 before 400 without permission', async () => {
    expect((await api(viewer.token).post(`${I}/receipts`, { bogus: 1 })).status).toBe(403);
    expect((await api(viewer.token).post(`${I}/issues`, {})).status).toBe(403);
    expect((await api(viewer.token).post(`${I}/counts`, {})).status).toBe(403);
    expect((await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic1', locationId: 'IL1', qty: 'x', unitCost: '1' })).status).toBe(400);
  });

  it('issue takes the oldest receipt first (FIFO); item shows the average of what is left', async () => {
    const r1 = await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic1', locationId: 'IL1', qty: '3', unitCost: '10' });
    expect(r1.status).toBe(201);
    const r2 = await api(keeper.token).post(`${I}/receipts`, { itemId: 'ic1', locationId: 'IL1', qty: '4', unitCost: '11.333333' });
    expect(r2.status).toBe(201);
    // (3*10 + 4*11.333333)/7 = 10.761904571428… → 10.761905
    expect(String((await item('ic1')).avgCost)).toBe('10.761905');
    expect(String((await item('ic1')).lastCost)).toBe('11.333333');
    const iss = await api(keeper.token).post(`${I}/issues`, { itemId: 'ic1', locationId: 'IL1', qty: '2' });
    expect(iss.status).toBe(201);
    const mv = { c: String((await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.movements' AND data->>'type'='out' AND data->>'itemId'='ic1'`))[0].data.unitCost) };
    expect(mv.c).toBe('10'); // من أقدم وارد
    expect(String((await item('ic1')).avgCost)).toBe('11.066666'); // (1×10 + 4×11.333333) ÷ 5
  });

  it('negative stock is refused with 409', async () => {
    const r = await api(keeper.token).post(`${I}/issues`, { itemId: 'ic1', locationId: 'IL1', qty: '100' });
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toContain('NEGATIVE_STOCK');
    expect((await t.ds.query(`SELECT wh_balance('ic1','IL1')::text AS b`))[0].b).toMatch(/^5(\.0+)?$/);
  });

  it('valuation = qty × avg', async () => {
    const v = await api(keeper.token).get(`${I}/valuation`);
    expect(v.status).toBe(200);
    const row = (v.body.rows ?? v.body.items ?? []).find((x: { itemId: string }) => x.itemId === 'ic1');
    expect(row).toBeTruthy();
    expect(Number(row.value)).toBeCloseTo(55.333332, 5);
  });

  it('stocktake: numbering without gaps, lines, submit creates adjustments (NO_WORKFLOW surfaces), cancel releases number', async () => {
    const c1 = await api(keeper.token).post(`${I}/counts`, { locationId: 'IL1' });
    expect(c1.status).toBe(201);
    expect(c1.body.code).toMatch(/^STK-\d{4}-00001$/);
    const g = (await api(keeper.token).get(`${I}/counts/${c1.body.id}`)).body;
    expect(g.lines.find((l: { itemId: string }) => l.itemId === 'ic1').systemQty).toMatch(/^5/);
    const sv = await api(keeper.token).post(`${I}/counts/${c1.body.id}/lines`, { rev: g.rev, lines: [{ itemId: 'ic1', countedQty: '4' }] });
    expect(sv.status).toBe(200);
    expect((await api(viewer.token).post(`${I}/counts/${c1.body.id}/cancel`, { rev: 1, reason: 'xxx' })).status).toBe(403);
    const c2 = await api(keeper.token).post(`${I}/counts`, { locationId: 'IL1' });
    expect(c2.body.code).toMatch(/-00002$/);
    const g2 = (await api(keeper.token).get(`${I}/counts/${c2.body.id}`)).body;
    const cx = await api(keeper.token).post(`${I}/counts/${c2.body.id}/cancel`, { rev: g2.rev, reason: 'إلغاء اختبار' });
    expect(cx.status).toBe(200);
    // إرسال الفروق: من غير مسار اعتماد لازم يفشل برسالة واضحة (مش يعدّل المخزون)
    const sub = await api(keeper.token).post(`${I}/counts/${c1.body.id}/submit`, { rev: (await api(keeper.token).get(`${I}/counts/${c1.body.id}`)).body.rev });
    expect(sub.body.code).toBe("UNKNOWN_DOCUMENT_TYPE");
    expect((await t.ds.query(`SELECT wh_balance('ic1','IL1')::text AS b`))[0].b).toMatch(/^5(\.0+)?$/);
    // مسار اعتماد: بعد ضبطه الإرسال بينجح وبيربط التسوية
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'stock-adjustment', name: 'تسوية مخزنية', module: 'warehouses.home' });
    await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'stock-adjustment', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: mgr.id }] }] });
    const sub2 = await api(keeper.token).post(`${I}/counts/${c1.body.id}/submit`, { rev: (await api(keeper.token).get(`${I}/counts/${c1.body.id}`)).body.rev });
    expect(sub2.status).toBe(200);
    const after = (await api(keeper.token).get(`${I}/counts/${c1.body.id}`)).body;
    expect(after.status).toBe('submitted');
    expect(after.lines.find((l: { itemId: string }) => l.itemId === 'ic1').adjustmentId).toBeTruthy();
  });

  it('valuation as-of a past date replays movements (FIFO layers), read-only, validated (backlog #5)', async () => {
    await sync(t, admin, { changes: [{ collection: 'warehouses.items', id: 'ia1', op: 'upsert', baseRev: 0, set: { id: 'ia1', name: 'صنف تاريخي', code: 'IA1' } }] });
    const A = api(keeper.token);
    expect((await A.post(`${I}/receipts`, { itemId: 'ia1', locationId: 'IL1', qty: '3', unitCost: '10', date: '2020-01-10' })).status).toBe(201);
    expect((await A.post(`${I}/receipts`, { itemId: 'ia1', locationId: 'IL1', qty: '4', unitCost: '11.333333', date: '2020-02-10' })).status).toBe(201);
    expect((await A.post(`${I}/issues`, { itemId: 'ia1', locationId: 'IL1', qty: '2', date: '2020-03-01' })).status).toBe(201);
    const before = Number((await t.ds.query(`SELECT count(*)::int AS n FROM legacy_records`))[0].n);
    const at = async (d: string, extra = '') => (await A.get(`${I}/valuation?asOf=${d}${extra}`));
    const row = (b: { rows: { itemId: string }[] }) => b.rows.find((r) => r.itemId === 'ia1') as unknown as { qty: string; avgCost: string; value: string; costEstimated: boolean };
    let r = await at('2020-01-31'); expect(r.status).toBe(200); expect(r.body.asOf).toBe('2020-01-31');
    expect(row(r.body)).toMatchObject({ qty: '3.00000', avgCost: '10.000000', value: '30.000000', costEstimated: false });
    r = await at('2020-02-15');
    expect(row(r.body)).toMatchObject({ qty: '7.00000', avgCost: '10.761905', value: '75.333332' }); // 3×10 + 4×11.333333
    r = await at('2020-03-05');
    expect(row(r.body)).toMatchObject({ qty: '5.00000', avgCost: '11.066666', value: '55.333332' });
    r = await at('2019-12-31'); expect(r.body.rows.find((x: { itemId: string }) => x.itemId === 'ia1')).toBeUndefined();
    r = await at('2020-03-05', '&locationId=IL1'); expect(row(r.body).qty).toBe('5.00000');
    // اليوم = نفس نتيجة التقييم الحالي
    const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    expect((await at(iso)).body.totals.value).toBe((await A.get(`${I}/valuation`)).body.totals.value);
    expect((await at('2999-01-01')).status).toBe(400);
    expect((await at('not-a-date')).status).toBe(400);
    expect((await api(viewer.token).get(`${I}/valuation?asOf=2020-01-31`)).status).toBe(200); // عرض فقط
    expect(Number((await t.ds.query(`SELECT count(*)::int AS n FROM legacy_records`))[0].n)).toBe(before); // قراءة بس
  });
});
