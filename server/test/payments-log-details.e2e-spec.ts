import { newUser, sync } from './app';
import { G, J, liveLedger, LiveLedger, up } from './live-ledger';

/**
 * «عرض» من سجل المدفوعات: ورقة الحركة كاملة (دفعت إيه، وقيدها، ومرفقاتها)، واللي المستخدم يقدر يعمله فيها.
 * والدفعة اللي على الحساب بتتربط بفاتورة بعدين من غير ما قيدها المرحَّل يتغيّر. بيانات صناعية بس.
 */
describe('payments log: the paper behind every row', () => {
  const L = `${G}/payments-log`, S = '/api/v1/subcontractors', F = '/api/v1/fixed-assets', E = '/api/v1/general-expenses', SP = '/api/v1/supplier-payments', D = '/api/v1/dues', C = '/api/v1/client-collections';
  let x: LiveLedger, maker = '', sub = '', expense: J = {}, asset: J = {};
  const id: Record<string, string> = {};
  const code = (r: { status: number; body: J }) => [r.status, r.body.code];
  const ok = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([[200, 201].includes(b.status), b.body.message]).toEqual([true, undefined]); return b.body; };
  const paper = (type: string, of: string, tok?: string) => ok(x.get(`${L}/${type}/${of}`, tok));
  const right = (page: string, ...on: ('add' | 'edit' | 'delete')[]) => ({ page, view: true, add: on.includes('add'), edit: on.includes('edit'), delete: on.includes('delete') });
  const user = async (name: string, pages: J[], extra: J = {}) => (await newUser(x.t, x.admin, name, 'custom', { editData: true, deleteData: true, pages, ...extra })).token;
  const invoice = (key: string, no: string, supplierId: string, net: number) => up('ledger.invoices', key, { supplierId, invoiceNo: no, date: '2026-01-05', baseValue: net, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: net, netInvoice: net, isReturn: false, attachments: [] });
  const link = (of: string, body: J, tok?: string) => x.t.http().patch(`${SP}/${of}/invoice`).set('Authorization', `Bearer ${tok ?? x.admin}`).send(body);

  beforeAll(async () => {
    x = await liveLedger([
      up('projects', 'p1', { name: 'برج النخيل', code: 'PRJ-1' }), up('clients.customers', 'cu1', { name: 'شركة الأمل' }),
      up('ledger.suppliers', 'sp1', { name: 'مورد الأسمنت' }), up('ledger.suppliers', 'sp2', { name: 'مورد المعدات' }),
      up('employees', 'e1', { code: 'EMP-1', name: 'منى المحاسبة', status: 'active', salary: 6000, hireDate: '2025-01-01' }),
      // دفعتين قديمتين من قبل ما الحسابات تبدأ: من غير اتجاه، والتانية كمان من غير رقم
      up('ledger.payments', 'old1', { supplierId: 'sp2', date: '2026-02-09', amount: 7, method: 'نقدي', paymentNo: 900 }), up('ledger.payments', 'old2', { supplierId: 'sp2', date: '2026-02-09', amount: 1, method: 'نقدي' }),
    ], async (post) => {
      sub = (await post(`${S}/parties`, { name: 'مقاول المباني' })).body.id;
      return [{ account: '2212', credit: '500', party: ['subcontractor', sub] }];
    });
    expect((await sync(x.t, x.admin, { changes: [invoice('i1', 'INV-1', 'sp1', 1000), invoice('i2', 'INV-2', 'sp1', 300), invoice('i3', 'INV-3', 'sp1', 50), invoice('i9', 'INV-9', 'sp2', 900)] })).body.conflicts).toEqual([]);
    await x.accrue('2026-01');
    maker = (await newUser(x.t, x.admin, 'plg_maker', 'admin')).token;
    // سند شيك على فاتورتين، ودفعة على الحساب، وتحصيل، ومرتب، ومقاول، وأصل آجل، ومصروف آجل
    id.voucher = (await ok(x.post(SP, { supplierId: 'sp1', date: '2026-02-01', direction: 'pay', amount: '1200', allocations: [{ invoiceId: 'i1', amount: '1000' }, { invoiceId: 'i2', amount: '200' }], treasuryId: x.bank, method: 'شيك', transferRef: 'CH-55', chequeBank: 'بنك مصر', chequeDue: '2026-03-01', notes: 'توريد حديد' }))).id;
    id.account = (await ok(x.post(SP, { supplierId: 'sp1', date: '2026-02-02', direction: 'pay', amount: '100', general: true, treasuryId: x.cash }))).id;
    id.collection = (await ok(x.post(C, { customerId: 'cu1', projectId: 'p1', collectionDate: '2026-02-03', amount: '700', method: 'نقدي', treasuryId: x.cash, notes: 'تحت الحساب' }))).id;
    id.salary = (await ok(x.post(`${D}/pay-many`, { month: '2026-01', date: '2026-02-04', items: [{ personType: 'employee', personId: 'e1', amount: '400' }], treasuryId: x.cash }))).ids[0];
    await ok(x.post(`${D}/pay-many`, { month: '2026-01', date: '2026-02-04', type: 'advance', items: [{ personType: 'employee', personId: 'e1', amount: '500' }], treasuryId: x.cash }));
    id.cut = (await ok(x.post(`${D}/pay-many`, { month: '2026-01', date: '2026-02-06', items: [{ personType: 'employee', personId: 'e1', amount: '300', deduct: '200' }], treasuryId: x.cash }))).ids[0];
    id.sub = (await ok(x.post(`${S}/payments`, { subcontractorId: sub, kind: 'pay', date: '2026-02-05', amount: '150', treasuryId: x.cash }))).id;
    const centers = (await x.get(`${G}/cost-centers`)).body.rows;
    const a = await ok(x.post(F, { name: 'حفار', category: 'equipment', acquireDate: '2026-01-10', cost: '3000', lifeMonths: 60, costCenterId: centers.find((r: J) => r.code === 'EQP').id, fund: 'credit', supplierId: 'sp2' }, maker));
    asset = await ok(x.post(`${F}/${a.id}/approve`, { rev: a.rev }));
    const p = await ok(x.post(`${F}/payments`, { assetId: asset.id, date: '2026-02-06', amount: '1000', treasuryId: x.bank, method: 'تحويل بنكي', reference: 'TR-2' }, maker));
    id.asset = (await ok(x.post(`${F}/payments/${p.id}/approve`, { rev: p.rev }))).id;
    let g = await ok(x.post(E, { expenseDate: '2026-01-15', description: 'إيجار المقر', accountId: x.account['6124'], payMethod: 'credit', creditAccountId: x.account['2242'], partyName: 'مالك المقر', docType: 'none', lines: [{ description: 'إيجار', quantity: '1', unitPrice: '800' }] }, maker));
    g = await ok(x.post(`${E}/${g.id}/submit`, { rev: g.rev }, maker));
    expense = await ok(x.post(`${E}/${g.id}/approve`, { rev: g.rev }));
    id.expense = (await ok(x.post(`${E}/${expense.id}/payments`, { payDate: '2026-02-07', amount: '300', payMethod: 'cash', payAccountId: x.account['1211'], method: 'نقدي' }))).payments.rows.at(-1).id;
  });
  afterAll(async () => x?.close());

  it('a supplier voucher shows every invoice it paid, the cheque, the entry and who wrote it', async () => {
    const d = await paper('supplier-payment', id.voucher);
    expect(d.row).toMatchObject({ sourceId: id.voucher, partyName: 'مورد الأسمنت', method: 'شيك', ref: 'CH-55', amount: '1000.000000', state: 'pending' });
    expect([d.total, d.docs, d.chequeBank, d.chequeDue, d.notes, d.rev]).toEqual(['1200.000000', [{ label: 'فاتورة', ref: 'INV-1', amount: '1000.000000', source: { type: 'supplier-invoice', id: 'i1' } }, { label: 'فاتورة', ref: 'INV-2', amount: '200.000000', source: { type: 'supplier-invoice', id: 'i2' } }], 'بنك مصر', '2026-03-01', 'توريد حديد', 1]);
    expect([d.createdBy.length > 0, d.createdAt]).toEqual([true, x.today()]);
    expect(d.journals.map((j: J) => [/^JV-2026-\d+$/.test(j.number), j.date, j.statusLabel, j.reversal])).toEqual([[true, '2026-02-01', 'مرحّل', false], [true, '2026-02-01', 'مرحّل', false]]);
    expect(d.files).toEqual({ collection: 'ledger.payments', recordId: id.voucher, canEdit: true });
    expect(d.can).toEqual({ cancel: true, link: false, edit: false, classify: false });
  });

  it('every other kind says what it paid and where its attachments are kept', async () => {
    const seen = async (type: string, of: string) => { const d = await paper(type, of); return [d.total, d.docs, d.files?.collection, d.files?.recordId, d.journals.length, d.can.cancel]; };
    expect(await seen('supplier-payment', id.account)).toEqual(['100.000000', [{ label: 'على الحساب', ref: '', amount: '100.000000' }], 'ledger.payments', id.account, 1, true]);
    expect(await seen('client-collection', id.collection)).toEqual(['700.000000', [{ label: 'على الحساب', ref: '', amount: '700.000000' }], 'client-collections', id.collection, 1, true]);
    expect(await seen('worker-payment', id.salary)).toEqual(['400.000000', [{ label: 'مستحقات يناير 2026', ref: '', amount: '400.000000' }], 'workerPayments', id.salary, 1, true]);
    expect(await seen('subcontractor-payment', id.sub)).toEqual(['150.000000', [{ label: 'مستحقات مقاول باطن', ref: '', amount: '150.000000' }], 'subcontractor-payments', id.sub, 1, true]);
    expect(await seen('asset-payment', id.asset)).toEqual(['1000.000000', [{ label: 'حفار', ref: asset.code, amount: '1000.000000' }], 'fixed-assets', asset.id, 1, true]);
    expect(await seen('expense-payment', id.expense)).toEqual(['300.000000', [{ label: 'إيجار المقر', ref: expense.code, amount: '300.000000' }], 'general-expenses', expense.id, 1, true]);
    // اللي اتخصم من السلفة مع الدفعة مالوش فلوس، وبيرجع سلفة مفتوحة لو الدفعة اتلغت
    const cut = await paper('worker-payment', id.cut);
    expect([cut.total, cut.docs, cut.deducted]).toEqual(['300.000000', [{ label: 'مستحقات يناير 2026', ref: '', amount: '300.000000' }, { label: 'اتخصم من السلفة (من غير صرف)', ref: '', amount: '200.000000' }], '200.000000']);
    expect((await paper('worker-payment', id.salary)).deducted).toBe('');
    const c = await paper('client-collection', id.collection);
    expect([c.projectName, c.notes]).toEqual(['برج النخيل', 'تحت الحساب']);
  });

  it('403 before 400 and 404, and nobody opens a paper his own list hides', async () => {
    const none = await user('plg_none', [right('warehouses.home')]), clerk = await user('plg_clerk', [right('ledger.payments')]), till = await user('plg_till', [right('gl.treasury')]);
    for (const path of [`supplier-payment/${id.voucher}`, 'supplier-payment/nope', 'bad-type/x']) expect([path, (await x.get(`${L}/${path}`, none)).status]).toEqual([path, 403]);
    for (const path of [`worker-payment/${id.salary}`, 'worker-payment/nope']) expect([path, (await x.get(`${L}/${path}`, clerk)).status]).toEqual([path, 403]);
    expect([(await x.get(`${L}/supplier-payment/nope`, clerk)).status, (await x.get(`${L}/bad-type/x`, clerk)).status]).toEqual([404, 400]);
    // صفحة الخزائن بتشوف الشيك ومابتشوفش الدفعة النقدي — لا في القايمة ولا من الرابط
    const cheque = await paper('supplier-payment', id.voucher, till);
    expect([cheque.total, cheque.files, cheque.can]).toEqual(['1200.000000', null, { cancel: false, link: false, edit: false, classify: false }]);
    expect((await x.get(`${L}/supplier-payment/${id.account}`, till)).status).toBe(404);
    const scoped = await user('plg_scope', [right('clients.collections')], { projectScope: ['p2'] });
    expect((await x.get(`${L}/client-collection/${id.collection}`, scoped)).status).toBe(404);
  });

  describe('an on-account payment can be tied to an invoice later', () => {
    it('permission first, then only an on-account payment, to an open invoice of the same supplier that can hold all of it', async () => {
      const viewer = await user('plg_view', [right('ledger.payments', 'add', 'delete')]);
      for (const of of [id.account, 'nope']) expect([of, (await link(of, { rev: 1, invoiceId: 'i2' }, viewer)).status]).toEqual([of, 403]);
      expect(code(await link('nope', { rev: 1, invoiceId: 'i2' }))).toEqual([404, 'NOT_FOUND']);
      expect(code(await link(id.account, { rev: 9, invoiceId: 'i2' }))).toEqual([409, 'CONFLICT']);
      expect(code(await link(id.voucher, { rev: 1, invoiceId: 'i2' }))).toEqual([409, 'NOT_ON_ACCOUNT']);
      expect(code(await link(id.account, { rev: 1, invoiceId: 'i9' }))).toEqual([400, 'BAD_INVOICE']);
      expect(code(await link(id.account, { rev: 1, invoiceId: 'i3' }))).toEqual([400, 'OVER_INVOICE_REMAINING']);
      const back = await ok(x.post(SP, { supplierId: 'sp1', date: '2026-02-08', direction: 'collect', amount: '5', general: true, treasuryId: x.cash }));
      expect(code(await link(back.id, { rev: 1, invoiceId: 'i2' }))).toEqual([409, 'NOT_ON_ACCOUNT']);
      await ok(x.post(`${SP}/${back.id}/cancel`, { rev: 1, reason: 'تجربة' }));
    });

    it('the invoice closes, the supplier owes the same, and the posted entry is untouched', async () => {
      const net = async () => (await x.get(`${SP}/due/sp1`)).body.net, open = async () => (await x.get(`${SP}/open-invoices?supplierId=sp1`)).body.map((i: J) => [i.id, i.remaining]).sort();
      const journals = async () => (await x.t.ds.query(`SELECT count(*)::int AS n FROM gl_journals`))[0].n;
      const before = [await net(), await x.entry('supplier-payment', id.account), await journals()];
      expect([before[0], await open(), (await paper('supplier-payment', id.account)).can.link]).toEqual(['50.000000', [['i2', '100.000000'], ['i3', '50.000000']], true]);
      const r = await link(id.account, { rev: 1, invoiceId: 'i2' });
      expect([r.status, r.body.invoiceNo, r.body.amount]).toEqual([200, 'INV-2', 100]);
      expect(await open()).toEqual([['i3', '50.000000']]);
      expect([await net(), await x.entry('supplier-payment', id.account), await journals()]).toEqual(before);
      const d = await paper('supplier-payment', id.account);
      expect([d.docs, d.can.link]).toEqual([[{ label: 'فاتورة', ref: 'INV-2', amount: '100.000000', source: { type: 'supplier-invoice', id: 'i2' } }], false]);
      expect((await x.t.ds.query(`SELECT count(*)::int AS n FROM changes WHERE collection = 'ledger.payments' AND record_id = $1`, [id.account]))[0].n).toBe(2);
      await x.settled();
    });
  });

  it('the cancel button appears exactly for the one the server lets cancel', async () => {
    const cases: [string, string, string, J[], J[], J?][] = [
      ['client-collection', id.collection, `${C}/${id.collection}`, [right('clients.collections')], []],
      ['supplier-payment', id.account, `${SP}/${id.account}`, [right('ledger.payments', 'edit')], [right('ledger.payments', 'delete')]],
      ['worker-payment', id.salary, `${D}/pay/${id.salary}`, [right('workerDues', 'edit')], [right('workerDues', 'delete')]],
      ['subcontractor-payment', id.sub, `${S}/payments/${id.sub}`, [right('subcontractors.home')], [right('subcontractors.home', 'edit')]],
      ['asset-payment', id.asset, `${F}/payments/${id.asset}`, [right('gl.assets', 'edit')], [right('gl.assets', 'edit')], { cancel: true }],
      ['expense-payment', id.expense, `${E}/${expense.id}/payments/${id.expense}`, [right('expenses', 'edit')], [right('expenses')], { pay: true }],
    ];
    const inList = async (of: string, tok: string) => (await ok(x.get(L, tok))).rows.find((r: J) => r.sourceId === of).cancel;
    for (const [type, of, path, without, withIt, actions] of cases) {
      const no = await user(`no_${type.replace(/\W/g, '')}`, without);
      const d = await paper(type, of, no);
      expect([type, await inList(of, no), d.can.cancel, (await x.post(`${path}/cancel`, { rev: d.rev, reason: 'تجربة' }, no)).status]).toEqual([type, false, false, 403]);
      if (!withIt.length) continue;
      const u = await newUser(x.t, x.admin, `yes_${type.replace(/\W/g, '')}`, 'custom', { editData: true, deleteData: true, pages: withIt });
      if (actions) await x.t.ds.query(`INSERT INTO user_action_permissions (user_id, action, scope, allowed) SELECT $1, k, '*', true FROM unnest($2::text[]) k`, [u.id, Object.keys(actions)]);
      expect([type, await inList(of, u.token), (await paper(type, of, u.token)).can.cancel, (await x.post(`${path}/cancel`, { rev: 99, reason: 'تجربة' }, u.token)).status]).toEqual([type, true, true, 409]);
    }
  });

  it('an old payment with no direction is called so in the log, until someone says which way it went', async () => {
    expect(await x.entry('supplier-payment', 'old1')).toEqual([]);
    const row = async () => { const r = (await ok(x.get(L + '?part=suppliers&party=supplier:sp2'))).rows.find((r: J) => r.sourceId === 'old1'); return [r.kindLabel, r.direction]; };
    expect([await row(), (await paper('supplier-payment', 'old1')).can.classify]).toEqual([['دفعة مورد قديمة من غير اتجاه', 'out'], true]);
    await ok(x.t.http().patch(`${SP}/old1/direction`).set('Authorization', `Bearer ${x.admin}`).send({ rev: 1, direction: 'collect' }));
    expect([await row(), (await paper('supplier-payment', 'old1')).can.classify]).toEqual([['استرداد من مورد', 'in'], false]);
    // قيدها كان ناقصه الاتجاه بس، فبيترحّل أول ما يتحدد
    expect(await x.entry('supplier-payment', 'old1')).toEqual([['2211', 0, 7, 'sp2'], ['1211', 7, 0, '']]);
  });

  it('an old payment that never had a number shows none, not a bare #', async () => {
    const codes = Object.fromEntries((await ok(x.get(L + '?part=suppliers&party=supplier:sp2'))).rows.map((r: J) => [r.sourceId, r.code]));
    expect([codes['old1'], codes['old2']]).toEqual(['#900', '']);
  });

  it('a cancelled paper still opens: the reason, both entries, and nothing left to do in it', async () => {
    await ok(x.post(`${SP}/${id.voucher}/cancel`, { rev: 1, reason: 'الشيك اتكتب غلط' }));
    const d = await paper('supplier-payment', id.voucher);
    expect([d.row.state, d.row.reason, d.row.cancelledAt, d.total, d.docs.length]).toEqual(['cancelled', 'الشيك اتكتب غلط', x.today(), '1200.000000', 2]);
    expect(d.journals.map((j: J) => j.reversal).sort()).toEqual([false, false, true, true]);
    expect(d.can).toEqual({ cancel: false, link: false, edit: false, classify: false });
    expect(d.files?.canEdit ?? false).toBe(false);
    await x.settled();
  });
});
