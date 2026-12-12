import { adminToken, bearer, createTestApp, TestApp } from './app';

/** backlog #1 — «تعديلات مخصصة» (extraFields) للأطراف: كتابة/قراءة/تحديث/حدود، للموردين والعملاء والعمال. بيانات اختبارية. */
describe('party custom fields (extraFields)', () => {
  let t: TestApp;
  let admin: string;
  let k = 0;
  const post = (p: string, b: object) => t.http().post(p).set(bearer(admin)).set({ 'idempotency-key': `cf-${Date.now()}-${++k}` }).send(b);
  const put = (p: string, b: object) => t.http().patch(p).set(bearer(admin)).set({ 'idempotency-key': `cf-${Date.now()}-${++k}` }).send(b);
  const get = (p: string) => t.http().get(p).set(bearer(admin));
  beforeAll(async () => { t = await createTestApp(); admin = await adminToken(t); });
  afterAll(async () => t?.close());

  it.each([['suppliers', { name: 'مورد حقول' }], ['customers', { name: 'عميل حقول' }]])('%s: create keeps trimmed custom fields; update replaces them; limits enforced', async (kind, base) => {
    const c = await post(`/api/v1/${kind}`, { ...base, extraFields: [{ label: '  رقم الرخصة ', value: 'A-1' }, { label: 'ملاحظة', value: 'x' }] });
    expect(c.status).toBe(201);
    const id = c.body.id;
    let r = await get(`/api/v1/${kind}/${id}`); expect(r.status).toBe(200);
    expect(r.body.extraFields).toEqual([{ label: 'رقم الرخصة', value: 'A-1' }, { label: 'ملاحظة', value: 'x' }]);
    const u = await put(`/api/v1/${kind}/${id}`, { ...base, rev: r.body.rev, extraFields: [{ label: 'جديد', value: 'y' }] });
    expect(u.status).toBe(200);
    r = await get(`/api/v1/${kind}/${id}`); expect(r.body.extraFields).toEqual([{ label: 'جديد', value: 'y' }]);
    const keep = await put(`/api/v1/${kind}/${id}`, { ...base, rev: r.body.rev, notes: 'تعديل من غير الحقول' }); // غياب الحقل = مايتمسحش
    expect(keep.status).toBe(200);
    expect((await get(`/api/v1/${kind}/${id}`)).body.extraFields).toEqual([{ label: 'جديد', value: 'y' }]);
    const many = Array.from({ length: 51 }, (_, i) => ({ label: `f${i}`, value: 'v' }));
    expect((await post(`/api/v1/${kind}`, { ...base, name: base.name + '2', extraFields: many })).status).toBe(400);
    expect((await post(`/api/v1/${kind}`, { ...base, name: base.name + '3', extraFields: [{ label: 'x'.repeat(101), value: 'v' }] })).status).toBe(400);
    expect((await post(`/api/v1/${kind}`, { ...base, name: base.name + '4', extraFields: [{ label: 'a' }] })).status).toBe(400);
  });
});
