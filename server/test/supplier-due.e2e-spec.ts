import { SupplierPaymentsService } from '../src/supplier-payments/supplier-payments.service';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * «سداد الآن» للمورد: المقترح = الصافي المستحق بعد الدفعات اللي على الحساب، وأي زيادة عن الصافي ماتتسجّلش من غير تأكيد صريح
 * إنها دفعة مقدمة — من الشاشة أو من التعديل أو من مسار المزامنة.
 */
describe('supplier payment: the net owed is proposed and never exceeded silently', () => {
  let t: TestApp;
  let admin: string;
  let acc: string;
  let k = 0;
  const P = '/api/v1/supplier-payments', O = '/api/v1/gl/open-items';
  const up = (collection: string, id: string, set: Record<string, unknown>, baseRev = 0) => ({ collection, id, op: 'upsert', baseRev, set: { id, ...set } });
  const inv = (id: string, supplierId: string, date: string, netInvoice: number) => up('ledger.invoices', id, { supplierId, invoiceNo: id.toUpperCase(), date, netInvoice, totalInvoice: netInvoice });
  const paid = (id: string, supplierId: string, amount: number, set: Record<string, unknown> = {}) => up('ledger.payments', id, { supplierId, date: '2027-01-10', direction: 'pay', method: 'نقدي', amount, invoiceId: '', ...set });
  const post = (body: Record<string, unknown>, tok = acc) => t.http().post(P).set(bearer(tok)).set('Idempotency-Key', `due-key-${++k}`).send({ date: '2027-01-15', direction: 'pay', ...body });
  const patch = (id: string, rev: number, body: Record<string, unknown>) => t.http().patch(`${P}/${id}`).set(bearer(acc)).send({ rev, date: '2027-01-15', direction: 'pay', supplierId: 's2', ...body });
  const get = async (path: string, tok = acc) => (await t.http().get(path).set(bearer(tok))).body;
  const net = async (sid: string) => (await get(`${P}/due/${sid}`)).net as string;
  const code = (r: { status: number; body: { code?: string } }) => [r.status, r.body.code];
  const count = async () => (await t.ds.query(`SELECT count(*)::int AS n FROM legacy_records WHERE collection = 'ledger.payments' AND deleted_at IS NULL`))[0].n as number;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('ledger.suppliers', 's1', { name: 'مورد بدفعة على الحساب' }), inv('i1', 's1', '2027-01-05', 3000), paid('p1', 's1', 1175.3),
      up('ledger.suppliers', 's2', { name: 'مورد برصيد افتتاحي', openingBalance: 200 }), inv('i2', 's2', '2027-01-05', 1000), inv('i3', 's2', '2027-01-06', 500),
      up('ledger.suppliers', 's3', { name: 'مورد من غير حساب' }),
    ] })).status).toBe(200);
    acc = (await newUser(t, admin, 'due_acc', 'custom', { pages: [{ page: 'ledger.payments', view: true, add: true, edit: true, delete: true }] })).token;
  });
  afterAll(async () => t?.close());

  it('invoice + on-account payment: the net is proposed, the same figure as the open balances screen', async () => {
    expect(await get(`${P}/due/s1`)).toEqual({ supplierId: 's1', name: 'مورد بدفعة على الحساب', net: '1824.700000', onAccount: '1175.300000',
      docs: [{ kind: 'supplier', invoiceId: 'i1', ref: 'I1', date: '2027-01-05', dueDate: null, amount: '1824.700000', remaining: '3000.000000' }] });
    const rows = (await get(`${O}?side=payable`)).rows as { partyId: string; amount: string; action: { invoiceId: string } }[];
    expect(rows.filter((r) => r.partyId === 's1').map((r) => [r.amount, r.action.invoiceId])).toEqual([['1824.700000', 'i1']]);
    expect((await get(`${P}/due/s2`)).docs.map((d: { kind: string; amount: string }) => [d.kind, d.amount])).toEqual([['opening', '200.000000'], ['supplier', '1000.000000'], ['supplier', '500.000000']]);
  });

  it('permission first, then the unknown supplier', async () => {
    const none = (await newUser(t, admin, 'due_none', 'custom')).token;
    for (const id of ['s1', 'nope']) expect([id, (await t.http().get(`${P}/due/${id}`).set(bearer(none))).status]).toEqual([id, 403]);
    expect(code(await t.http().get(`${P}/due/nope`).set(bearer(acc)))).toEqual([404, 'NOT_FOUND']);
  });

  it('more than the net is refused without a word of consent, and no voucher number is lost', async () => {
    const before = await count();
    const over = await post({ supplierId: 's1', amount: '1824.71', allocations: [{ invoiceId: 'i1', amount: '1824.71' }] });
    expect([...code(over), over.body.owed, over.body.excess]).toEqual([409, 'OVER_BALANCE', '1824.700000', '0.010000']);
    expect(code(await post({ supplierId: 's1', amount: '3000', allocations: [{ invoiceId: 'i1', amount: '3000' }] }))).toEqual([409, 'OVER_BALANCE']);
    expect(code(await post({ supplierId: 's3', amount: '1', general: true }))).toEqual([409, 'OVER_BALANCE']);
    expect(await count()).toBe(before);
    const exact = await post({ supplierId: 's1', amount: '1824.7', allocations: [{ invoiceId: 'i1', amount: '1824.7' }] });
    expect([exact.status, exact.body.internalNo]).toEqual([201, 'PV-2027-00001']);
    expect(await get(`${P}/due/s1`)).toMatchObject({ net: '0.000000', docs: [] });
    expect(((await get(`${O}?side=payable`)).rows as { partyId: string }[]).filter((r) => r.partyId === 's1')).toEqual([]);
  });

  it('the excess is recorded only when it is confirmed as an advance', async () => {
    const r = await post({ supplierId: 's1', amount: '500', general: true, advance: true });
    expect([r.status, r.body.internalNo, await net('s1')]).toEqual([201, 'PV-2027-00002', '-500.000000']);
    // المورد اللي واخد زيادة: أي دفعة جديدة ليه مقدمة كلها
    const more = await post({ supplierId: 's1', amount: '10', general: true });
    expect([more.body.code, more.body.owed, more.body.excess]).toEqual(['OVER_BALANCE', '0.000000', '10.000000']);
    // التحصيل من المورد مش صرف: مالوش السقف ده
    expect([(await post({ supplierId: 's1', direction: 'collect', amount: '200', general: true })).status, await net('s1')]).toEqual([201, '-300.000000']);
  });

  it('editing a payment that is not posted follows the same limit; an edit that adds no money does not', async () => {
    const p = (await post({ supplierId: 's2', amount: '1000', general: true })).body;
    expect(await net('s2')).toBe('700.000000');
    const over = await patch(p.id, p.rev, { amount: '1700.01' });
    expect([...code(over), over.body.owed]).toEqual([409, 'OVER_BALANCE', '1700.000000']);
    const full = await patch(p.id, p.rev, { amount: '1700' });
    expect([full.status, await net('s2')]).toEqual([200, '0.000000']);
    const adv = await patch(p.id, full.body.rev, { amount: '1800', advance: true });
    expect([adv.status, await net('s2')]).toEqual([200, '-100.000000']);
    const note = await patch(p.id, adv.body.rev, { amount: '1800', notes: 'بيان' });
    expect([note.status, note.body.notes]).toEqual([200, 'بيان']);
    expect(code(await patch(p.id, note.body.rev, { supplierId: 's3', amount: '5' }))).toEqual([409, 'OVER_BALANCE']);
  });

  it('the generic save path has the same limit, counted after the whole request', async () => {
    const save = async (...changes: unknown[]) => code(await sync(t, admin, { changes }));
    expect(await save(paid('g1', 's3', 50))).toEqual([409, 'OVER_BALANCE']);
    expect(await save(inv('i9', 's3', '2027-01-08', 50), paid('g1', 's3', 50))).toEqual([200, undefined]);
    const rev = async (id: string) => (await t.ds.query(`SELECT rev FROM legacy_records WHERE collection = 'ledger.payments' AND id = $1`, [id]))[0].rev as number;
    expect(await save({ collection: 'ledger.payments', id: 'g1', op: 'upsert', baseRev: await rev('g1'), set: { amount: 60 } })).toEqual([409, 'OVER_BALANCE']);
    expect(await save({ collection: 'ledger.payments', id: 'g1', op: 'upsert', baseRev: await rev('g1'), set: { notes: 'بيان' } })).toEqual([200, undefined]);
    expect(await save(paid('g2', 's3', 70, { direction: 'collect' }))).toEqual([200, undefined]);
    expect(await net('s3')).toBe('70.000000');
  });

  it('a bulk save reads the books once, however many suppliers it pays, and still checks each one', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `b${i}`), name = (id: string) => `مورد الحفظ المجمّع ${id}`;
    const read = jest.spyOn(t.app.get(SupplierPaymentsService, { strict: false }) as unknown as { all: () => unknown }, 'all');
    expect((await sync(t, admin, { changes: ids.flatMap((id) => [up('ledger.suppliers', id, { name: name(id) }), inv(`inv-${id}`, id, '2027-01-05', 100), paid(`pay-${id}`, id, 60)]) })).status).toBe(200);
    expect(read.mock.calls.length).toBe(3); // الموردين والفواتير والدفعات
    read.mockRestore();
    const over = await sync(t, admin, { changes: ids.map((id) => paid(`pay2-${id}`, id, id === 'b7' ? 40.01 : 40)) });
    expect([...code(over), over.body.excess, String(over.body.message).includes(name('b7'))]).toEqual([409, 'OVER_BALANCE', '0.010000', true]);
    expect((await sync(t, admin, { changes: ids.map((id) => paid(`pay2-${id}`, id, 40)) })).status).toBe(200);
    expect([await net('b0'), await net('b7'), await net('b11')]).toEqual(['0.000000', '0.000000', '0.000000']);
  });
});
