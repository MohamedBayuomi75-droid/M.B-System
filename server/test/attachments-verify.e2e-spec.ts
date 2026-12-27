import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adminToken, bearer, createTestApp, sync, TestApp } from './app';
import { pdf, png } from '../src/files/file-fixtures.spec-helper';
import { verifyAttachments } from '../src/files/attachments-verify';

/** 12.6 — أداة التحقق من المرفقات: كل ملف ليه سجل وبصمة، ومفيش مرفق يتيم، والإصدارات سليمة. كل البيانات مصطنعة. */
describe('12.6 attachments verification tool', () => {
  let t: TestApp;
  let admin: string;
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });
  const upload = (collection: string, recordId: string, buf: Buffer, name: string, replaces?: string) =>
    t.http().post(`/api/attachments?collection=${encodeURIComponent(collection)}&recordId=${encodeURIComponent(recordId)}${replaces ? `&replaces=${replaces}` : ''}`).set(bearer(admin)).attach('file', buf, name);
  const ids: Record<string, string> = {};
  const q = (sql: string, p: unknown[] = []) => t.ds.query(sql, p);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [up('ledger.invoices', 'vi1', { supplierId: 's1', totalInvoice: 100 }), up('ledger.invoices', 'vi2', { supplierId: 's1', totalInvoice: 50 })] })).status).toBe(200);
    for (const [k, rec, buf, name] of [['a', 'vi1', pdf(), 'a.pdf'], ['b', 'vi1', png(), 'b.png'], ['c', 'vi2', pdf(), 'c.pdf']] as const) {
      const r = await upload('ledger.invoices', rec, buf, name);
      expect(r.status).toBe(201);
      ids[k] = r.body.id;
    }
    const v2 = await upload('ledger.invoices', 'vi1', png(), 'b2.png', ids.b);
    expect([v2.status, v2.body.version]).toEqual([201, 2]);
    ids.b2 = v2.body.id;
  });
  afterAll(async () => t?.close());

  it('a clean database passes, with counts only in the summary', async () => {
    const r = await verifyAttachments(t.ds, { deep: true });
    expect(r.ok).toBe(true);
    expect(r.totals).toMatchObject({ live: 4, superseded: 1, withContent: 4, legacyOnly: 0, ownerSoftDeleted: 0 });
    expect(Object.values(r.problems).every((x) => x === 0)).toBe(true);
    expect(r.details).toEqual({});
  });

  it('each kind of damage is caught and counted on the right attachment', async () => {
    // بصمة غلط (بصيغة سليمة) + حجم غلط + نوع مسجّل غلط + محتوى اتبوّظ
    await q(`UPDATE attachments SET sha256 = repeat('0', 64) WHERE id = $1`, [ids.a]);
    await q(`UPDATE attachments SET size_bytes = size_bytes + 1 WHERE id = $1`, [ids.c]);
    // السجل المالك اتحذف حذف ناعم: معلومة مش مشكلة
    const del = await sync(t, admin, { changes: [{ collection: 'ledger.invoices', id: 'vi2', op: 'delete', baseRev: 1 }] });
    expect([del.status, del.body.applied?.[0]?.op]).toEqual([200, 'delete']);
    // ملكية مش معروفة + من غير مالك + بنود سلامة/تسويات مش موجودة
    const ins = (c: string | null, o: string | null) => q(`INSERT INTO attachments (owner_collection, owner_id, filename, mime, size_bytes, sha256, kind, content)
      VALUES ($1, $2, 'x.png', 'image/png', $3, encode(sha256($4::bytea), 'hex'), 'png', $4::bytea) RETURNING id`, [c, o, png().length, png()]).then((r) => r[0].id as string);
    ids.unknown = await ins('no.such.collection', 'r1');
    ids.none = await ins(null, null);
    ids.field = await ins('safety.items', 'FI-404');
    ids.adj = await ins('stock.adjustments', '00000000-0000-0000-0000-000000000404');
    // إصدارين «آخر إصدار» لنفس السلسلة
    await q(`UPDATE attachments SET superseded_at = NULL WHERE id = $1`, [ids.b]);
    // محتوى مش من الأنواع المسموحة (بصمته وحجمه سليمين — الفحص العميق بس اللي يمسكه)
    const junk = Buffer.from('MZ not a real file');
    ids.junk = (await q(`INSERT INTO attachments (owner_collection, owner_id, filename, mime, size_bytes, sha256, kind, content)
      VALUES ('ledger.invoices', 'vi1', 'j.pdf', 'application/pdf', $1, encode(sha256($2::bytea), 'hex'), 'pdf', $2::bytea) RETURNING id`, [junk.length, junk]))[0].id;
    // نوع مسجّل غلط: PNG متسجّل pdf
    ids.kind = (await q(`INSERT INTO attachments (owner_collection, owner_id, filename, mime, size_bytes, sha256, kind, content)
      VALUES ('ledger.invoices', 'vi1', 'k.png', 'image/png', $1, encode(sha256($2::bytea), 'hex'), 'pdf', $2::bytea) RETURNING id`, [png().length, png()]))[0].id;
    // ملف قديم من غير محتوى ومن غير بصمة
    ids.legacy = (await q(`INSERT INTO attachments (owner_collection, owner_id, filename, mime, size_bytes, legacy_path) VALUES ('ledger.invoices', 'vi1', 'old.pdf', 'application/pdf', 3, 'C:\\old\\old.pdf') RETURNING id`))[0].id;

    const shallow = await verifyAttachments(t.ds);
    expect(shallow.problems.rejectedByInspector + shallow.problems.kindMismatch).toBe(0); // من غير --deep مفيش فحص للمحتوى
    const r = await verifyAttachments(t.ds, { deep: true });
    expect(r.ok).toBe(false);
    expect(r.problems).toMatchObject({ hashMismatch: 1, sizeMismatch: 1, missingHash: 1, noStoredFile: 0, noOwner: 1, ownerMissing: 2, unknownOwnerType: 1, multipleLatest: 1, rejectedByInspector: 1, kindMismatch: 1 });
    expect(r.details.hashMismatch).toEqual([ids.a]);
    expect(r.details.sizeMismatch).toEqual([ids.c]);
    expect(r.details.missingHash).toEqual([ids.legacy]);
    expect(r.details.noOwner).toEqual([ids.none]);
    expect(r.details.unknownOwnerType).toEqual([ids.unknown]);
    expect(r.details.ownerMissing.sort()).toEqual([ids.field, ids.adj].sort());
    expect(r.details.multipleLatest).toEqual([ids.b]);
    expect(r.details.rejectedByInspector).toEqual([ids.junk]);
    expect(r.details.kindMismatch).toEqual([ids.kind]);
    expect(r.totals).toMatchObject({ legacyOnly: 1, ownerSoftDeleted: 1 });
    // ولو السجل اتشال من القاعدة خالص (مش حذف ناعم) يبقى يتيم
    await q(`UPDATE attachments SET owner_id = 'vi404' WHERE id = $1`, [ids.c]);
    const r2 = await verifyAttachments(t.ds);
    expect([r2.totals.ownerSoftDeleted, r2.details.ownerMissing.includes(ids.c)]).toEqual([0, true]);
    await q(`UPDATE attachments SET owner_id = 'vi2' WHERE id = $1`, [ids.c]);
  });

  it('broken version chains: the original is gone, or the version moved to another record', async () => {
    await q(`UPDATE attachments SET superseded_at = now() WHERE id = $1`, [ids.b]); // رجّع السلسلة سليمة
    await q(`UPDATE attachments SET owner_id = 'vi9' WHERE id = $1`, [ids.b2]);
    let r = await verifyAttachments(t.ds);
    expect([r.problems.multipleLatest, r.details.versionOwnerMismatch]).toEqual([0, [ids.b2]]);
    await q(`UPDATE attachments SET owner_id = 'vi1' WHERE id = $1`, [ids.b2]);
    // الحماية بتمنع تعليم المرفق محذوف: نعطّلها هنا عشان نحاكي ضرر حصل من برّه البرنامج
    await q(`ALTER TABLE attachments DISABLE TRIGGER ALL`);
    await q(`UPDATE attachments SET deleted_at = now() WHERE id = $1`, [ids.b]); // المحذوف لسه موجود كأصل → مش مكسورة
    r = await verifyAttachments(t.ds);
    expect(r.problems.brokenVersion).toBe(0);
    await q(`UPDATE attachments SET version_of = gen_random_uuid() WHERE id = $1`, [ids.b2]);
    await q(`ALTER TABLE attachments ENABLE TRIGGER ALL`);
    r = await verifyAttachments(t.ds);
    expect(r.details.brokenVersion).toEqual([ids.b2]);
  });

  it('--dir: a file on disk without a record, and a legacy record without its file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'att-verify-'));
    try {
      writeFileSync(join(dir, 'has-record.png'), png());
      writeFileSync(join(dir, 'orphan.bin'), Buffer.from('مالوش سجل'));
      let r = await verifyAttachments(t.ds, { dir });
      expect(r.folder).toEqual({ files: 2, matched: 1 });
      expect([r.problems.filesWithoutRecord, r.problems.recordsWithoutFile]).toEqual([1, 1]);
      expect(r.details.filesWithoutRecord).toEqual(['file#2']); // رقم بس — مفيش اسم ملف في التقرير
      writeFileSync(join(dir, 'old.pdf'), Buffer.from('old'));
      r = await verifyAttachments(t.ds, { dir });
      expect(r.problems.recordsWithoutFile).toBe(0); // الملف القديم اتلاقى بالاسم في المجلد
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the tool only reads: nothing in the database changed', async () => {
    const before = await q(`SELECT md5(string_agg(t::text, '' ORDER BY id)) AS h FROM attachments t`);
    await verifyAttachments(t.ds, { deep: true });
    expect(await q(`SELECT md5(string_agg(t::text, '' ORDER BY id)) AS h FROM attachments t`)).toEqual(before);
  });
});
