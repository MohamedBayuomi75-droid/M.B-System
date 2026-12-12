import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/** D6: تعديلات مخصصة — تعريف خانات للعملاء/الموردين، التحقق عند الحفظ، والتعطيل بدل المسح. بيانات صناعية بس */
describe('D6: custom fields', () => {
  let t: TestApp;
  let admin: string;
  const H = () => ({ ...bearer(admin) });
  const field = (o: Record<string, unknown>) => ({ required: false, options: [], active: true, ...o });
  const put = (entity: string, rev: number, fields: unknown[]) => t.http().put(`/api/v1/settings/custom-fields/${entity}`).set(H()).send({ rev, fields });
  const rev = async () => (await t.http().get('/api/v1/settings/custom-fields').set(H())).body.rev as number;
  let n = 0;
  const cus = (extra: unknown) => t.http().post('/api/v1/customers').set(H()).set('Idempotency-Key', `cf-cus-key-${++n}-${Date.now()}`).send({ name: `عميل مخصص ${n}`, extraFields: extra });

  beforeAll(async () => { t = await createTestApp(); admin = await adminToken(t); });
  afterAll(async () => t?.close());

  it('permissions: admin settings need manageUsers; reading needs the page view', async () => {
    const none = (await newUser(t, admin, 'cf_none', 'custom')).token;
    const viewer = (await newUser(t, admin, 'cf_viewer', 'viewer')).token;
    for (const tk of [none, viewer]) expect((await t.http().get('/api/v1/settings/custom-fields').set(bearer(tk))).status).toBe(403);
    expect((await t.http().get('/api/v1/custom-fields/customers').set(bearer(none))).status).toBe(403);
    expect((await t.http().get('/api/v1/custom-fields/customers').set(bearer(viewer))).status).toBe(200);
    expect((await t.http().get('/api/v1/custom-fields/nope').set(H())).status).toBe(404);
  });

  it('define fields, validate values on save, immutability and no removal', async () => {
    const r1 = await put('customers', await rev(), [
      field({ label: 'رقم السجل', type: 'text', required: true }),
      field({ label: 'عدد الفروع', type: 'number' }),
      field({ label: 'تاريخ التعاقد', type: 'date' }),
      field({ label: 'التقييم', type: 'list', options: ['أ', 'ب'] }),
    ]);
    expect(r1.status).toBe(200);
    const defs = r1.body.entities.find((e: { id: string }) => e.id === 'customers').fields;
    expect(defs).toHaveLength(4);
    expect(defs.every((d: { id: string }) => /^cf-/.test(d.id))).toBe(true);
    const active = (await t.http().get('/api/v1/custom-fields/customers').set(H())).body.fields;
    expect(active).toHaveLength(4);

    const code = async (r: { body: { code?: string } }) => r.body.code;
    expect(await code(await cus([]))).toBe('CF_REQUIRED');
    expect(await code(await cus([{ label: 'رقم السجل', value: '77' }, { label: 'عدد الفروع', value: 'abc' }]))).toBe('CF_NUMBER');
    expect(await code(await cus([{ label: 'رقم السجل', value: '77' }, { label: 'تاريخ التعاقد', value: '31/12/2026' }]))).toBe('CF_DATE');
    expect(await code(await cus([{ label: 'رقم السجل', value: '77' }, { label: 'التقييم', value: 'ج' }]))).toBe('CF_LIST');
    const ok = await cus([{ label: 'رقم السجل', value: '77' }, { label: 'عدد الفروع', value: '٣' }, { label: 'التقييم', value: 'أ' }]);
    expect(ok.status).toBe(201);

    // الاسم/النوع ثابتين، والمسح ممنوع
    const cur = (await t.http().get('/api/v1/settings/custom-fields').set(H())).body;
    const f = cur.entities[0].fields;
    expect((await put('customers', cur.rev, f.map((x: { label: string }, i: number) => (i === 0 ? { ...x, label: 'اسم جديد' } : x)))).body.code).toBe('CF_IMMUTABLE');
    expect((await put('customers', cur.rev, f.slice(1))).body.code).toBe('CF_REMOVE_FORBIDDEN');
    expect((await put('customers', cur.rev, [...f, field({ label: 'رقم السجل', type: 'text' })])).body.code).toBe('CF_LABEL_DUPLICATE');
    expect((await put('customers', cur.rev, [...f, field({ label: 'قايمة ناقصة', type: 'list', options: ['س'] })])).body.code).toBe('CF_OPTIONS');
    expect((await put('customers', 999999, f)).status).toBe(409);

    // التعطيل بيشيل الإلزام والتحقق، ومابيمسحش القيم القديمة
    const off = await put('customers', cur.rev, f.map((x: { label: string }) => (x.label === 'رقم السجل' ? { ...x, active: false } : x)));
    expect(off.status).toBe(200);
    expect((await t.http().get('/api/v1/custom-fields/customers').set(H())).body.fields).toHaveLength(3);
    expect((await cus([])).status).toBe(201);
  });
});
