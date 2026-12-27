import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { pdf, png } from '../src/files/file-fixtures.spec-helper';

/** السجل المركزي للمستندات (المرحلة 1): الترقيم، الإصدارات، عزل الصلاحيات، البيانات الوصفية، وحماية الملفات. */
describe('document register (phase 1)', () => {
  let t: TestApp;
  let admin: string;
  let safety: string; // سلامة وجودة على p1
  let ledger: string; // محاسب الموردين
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });
  const upload = (tok: string, collection: string, recordId: string, buf: Buffer = pdf(), name = 'مستند.pdf', replaces?: string) =>
    t.http().post(`/api/attachments?collection=${encodeURIComponent(collection)}&recordId=${encodeURIComponent(recordId)}${replaces ? `&replaces=${replaces}` : ''}`).set(bearer(tok)).attach('file', buf, name);
  const list = async (tok: string, qs = '') => (await t.http().get(`/api/v1/documents${qs}`).set(bearer(tok)).expect(200)).body as
    { total: number; items: { id: string; docNo: string; collection: string; version: number; title: string; expiryDate: string | null }[] };
  const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric' }).format(new Date());
  const no = (prefix: string, n: number) => `${prefix}-${year}-${String(n).padStart(6, '0')}`;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const r = await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'م1' }), up('projects', 'p2', { name: 'م2' }),
      up('workers', 'w1', { name: 'ع1', projectId: 'p1' }),
      up('ledger.invoices', 'inv1', { supplierId: 's1', totalInvoice: 100, projectId: 'p1' }),
      up('ledger.invoices', 'inv2', { supplierId: 's1', totalInvoice: 50, projectId: 'p2' }),
    ] });
    expect(r.status).toBe(200);
    safety = (await newUser(t, admin, 'doc_safety', 'safetyQuality', { projectScope: ['p1'] })).token;
    ledger = (await newUser(t, admin, 'doc_ledger', 'ledgerAccountant')).token;
  });
  afterAll(async () => t?.close());

  let inv1 = '';
  it('numbers each section separately without gaps, and a new version keeps its number', async () => {
    const a = await upload(admin, 'ledger.invoices', 'inv1');
    expect(a.status).toBe(201);
    expect(a.body.docNo).toBe(no('SUP', 1));
    inv1 = a.body.id;
    expect((await upload(admin, 'workers', 'w1', png(), 'بطاقة.png')).body.docNo).toBe(no('HR', 1));
    expect((await upload(admin, 'ledger.invoices', 'inv2')).body.docNo).toBe(no('SUP', 2));
    // ملف مرفوض مابيحرقش رقم
    await upload(admin, 'ledger.invoices', 'inv1', Buffer.from('MZ not a document'), 'x.pdf').expect(400);
    const v2 = await upload(admin, 'ledger.invoices', 'inv1', pdf(), 'نسخة أحدث.pdf', inv1);
    expect([v2.body.docNo, v2.body.version]).toEqual([no('SUP', 1), 2]);
    inv1 = v2.body.id;
    expect((await upload(admin, 'ledger.invoices', 'inv1')).body.docNo).toBe(no('SUP', 3));
    const audit = await t.http().get(`/api/v1/numbering/archive:sup:${year}/audit`).set(bearer(admin)).expect(200);
    expect(audit.body).toMatchObject({ last: 3, issued: 3, missing: [] });
  });

  it('concurrent uploads never share a number', async () => {
    const rs = await Promise.all([0, 1, 2, 3, 4].map(() => upload(admin, 'projects', 'p1')));
    expect(rs.map((r) => r.body.docNo).sort()).toEqual([1, 2, 3, 4, 5].map((n) => no('PRJ', n)));
  });

  it('the project view is filtered by the permission on each source record', async () => {
    const all = await list(admin, '?projectId=p1');
    expect(all.items.map((d) => d.collection).sort()).toEqual(['ledger.invoices', 'ledger.invoices', 'projects', 'projects', 'projects', 'projects', 'projects', 'workers']);
    const s = await list(safety, '?projectId=p1');
    expect(s.items.filter((d) => d.collection === 'ledger.invoices' || d.collection === 'workers')).toEqual([]);
    expect(s.total).toBe(s.items.length);
    expect(s.items.length).toBeGreaterThan(0); // مستندات المشروع نفسه ظاهرة
    // نفس القاعدة على التنزيل المباشر وقايمة مرفقات العامل، مش على القايمة المجمّعة بس
    const hr = all.items.find((d) => d.collection === 'workers')!;
    await t.http().get(`/api/attachments/${hr.id}/content`).set(bearer(safety)).expect(403);
    await t.http().get('/api/attachments?collection=workers&recordId=w1').set(bearer(safety)).expect(403);
    expect((await list(safety, '?projectId=p2')).total).toBe(0);
    const l = await list(ledger);
    expect(l.items.some((d) => d.collection === 'ledger.invoices')).toBe(true);
    expect(l.items.some((d) => d.collection === 'workers')).toBe(false);
  });

  it('searches by number and filters by section; only the current version is listed', async () => {
    const one = await list(admin, `?q=${no('SUP', 1)}`);
    expect(one.items.map((d) => [d.id, d.version])).toEqual([[inv1, 2]]);
    expect((await list(admin, '?prefix=HR')).items.map((d) => d.docNo)).toEqual([no('HR', 1)]);
    const paged = await list(admin, '?prefix=PRJ&page=2&pageSize=2');
    expect([paged.total, paged.items.length]).toEqual([5, 2]);
  });

  it('metadata needs write permission on the source record and survives a new version', async () => {
    const patch = (tok: string, id: string, body: Record<string, unknown>) => t.http().patch(`/api/v1/documents/${id}`).set(bearer(tok)).send(body);
    const ok = await patch(admin, inv1, { title: 'فاتورة توريد', docType: 'فاتورة', issueDate: '2026-12-01', expiryDate: '2027-03-01' }).expect(200);
    expect(ok.body).toMatchObject({ title: 'فاتورة توريد', docType: 'فاتورة', issueDate: '2026-12-01', expiryDate: '2027-03-01' });
    await patch(safety, inv1, { title: 'x' }).expect((r) => expect([403, 404]).toContain(r.status));
    await patch(admin, inv1, { issueDate: '2027-01-10', expiryDate: '2027-01-01' }).expect(400);
    await patch(admin, inv1, { expiryDate: '2027-13-40' }).expect(400);
    const v3 = await upload(admin, 'ledger.invoices', 'inv1', pdf(), 'v3.pdf', inv1);
    inv1 = v3.body.id;
    expect((await list(admin, `?q=${no('SUP', 1)}`)).items[0]).toMatchObject({ version: 3, title: 'فاتورة توريد', expiryDate: '2027-03-01' });
  });

  it('the database refuses to delete or renumber any document, or to trash one of an accounting record', async () => {
    const q = (sql: string) => t.ds.query(sql, [inv1]);
    await expect(q('DELETE FROM attachments WHERE id = $1')).rejects.toThrow();
    await expect(q('UPDATE attachments SET deleted_at = now() WHERE id = $1')).rejects.toThrow();
    await expect(q(`UPDATE attachments SET doc_no = 'SUP-2000-000009' WHERE id = $1`)).rejects.toThrow();
  });
});
