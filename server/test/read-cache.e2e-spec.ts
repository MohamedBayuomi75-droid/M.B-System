import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { markFreshTx, resetRowCacheStats, rowCacheStats, sharedRows, unmarkFreshTx } from '../src/common/coalesce';

/**
 * 12.5ب (D-0025): كاش القراية (common/coalesce.ts) — «اكتب ← اقرا ← لازم الرقم الجديد» في كل شاشة عليها كاش:
 *  - السجلات نفسها، وشبكة اليوميات، وجدول المستحقات، وتكلفة المشاريع (by-project وone والشاملة).
 *  - التعديل والحذف، مش الإضافة بس.
 *  - نطاق المشاريع: مستخدم محصور في مشروع مايشوفش نتيجة محفوظة لمستخدم شايف الكل (والعكس).
 *  - القراية الثانية من غير كتابة بتيجي من الكاش، والكتابة في مجموعة مابتمسحش كاش مجموعة تانية.
 *  - النتيجة المشتركة متجمّدة (محدّش يقدر يعدّل فيها).
 */
describe('12.5b read cache: fresh after every write', () => {
  let t: TestApp;
  let admin: string;
  let n = 0;
  const up = (collection: string, id: string, set: Record<string, unknown>, baseRev = 0) => ({ collection, id, op: 'upsert', baseRev, set: { id, ...set } });
  const del = (collection: string, id: string, baseRev: number) => ({ collection, id, op: 'delete', baseRev });
  const write = async (changes: Record<string, unknown>[]) => { const r = await sync(t, admin, { changes }); expect(r.status).toBe(200); expect(r.body.conflicts).toEqual([]); return r.body; };
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok)).expect(200)).body;
  const revOf = async (collection: string, id: string) => Number((await t.ds.query(`SELECT rev FROM legacy_records WHERE collection = $1 AND id = $2`, [collection, id]))[0].rev);
  const ATT = (id: string, pid: string, date: string, project: string, extra: Record<string, unknown> = {}) =>
    up('workerAttendance', id, { personType: 'worker', personKind: 'worker', personId: pid, workerId: pid, date, status: 'present', days: 1, dayWage: 300, deduction: 0, project, notes: '', ...extra });
  const gridRow = async (pid: string, tok = admin) => ((await get('/api/v1/dailies/grid?tab=workers&from=2026-03-01&to=2026-03-31', tok)).rows as { id: string; totalDays: string; records: unknown[] }[]).find((r) => r.id === pid);
  const duesRow = async (pid: string) => ((await get('/api/v1/dues/table?tab=workers')).rows as { id: string; paid: number; days: number }[]).find((r) => r.id === pid);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    await write([
      up('projects', 'pA', { name: 'مشروع أ', code: 'PA', status: 'active', budget: 100000 }),
      up('projects', 'pB', { name: 'مشروع ب', code: 'PB', status: 'active', budget: 100000 }),
      up('workers', 'w1', { code: 'W-1', name: 'عامل واحد', status: 'active', dailyWage: 300 }),
      up('workers', 'w2', { code: 'W-2', name: 'عامل اتنين', status: 'active', dailyWage: 300 }),
      ATT('a1', 'w1', '2026-03-01', 'مشروع أ', { projectId: 'pA' }),
      ATT('a2', 'w2', '2026-03-01', 'مشروع ب', { projectId: 'pB' }),
    ]);
  });
  afterAll(async () => t?.close());

  it('records: second read is a cache hit, a write reloads only that collection, cached rows are frozen', async () => {
    const first = await sharedRows(t.ds, 'workers');
    resetRowCacheStats();
    const again = await sharedRows(t.ds, 'workers');
    expect(again).toBe(first); // نفس الكائن من الكاش
    expect(rowCacheStats()).toMatchObject({ hits: 1, loads: 0 });
    expect(Object.isFrozen(first) && Object.isFrozen(first[0]) && Object.isFrozen(first[0].data)).toBe(true);
    expect(() => { (first[0].data as Record<string, unknown>).name = 'تلاعب'; }).toThrow();

    await write([up('projects', 'pC', { name: 'مشروع ج', code: 'PC', status: 'active' })]); // مجموعة تانية
    expect(await sharedRows(t.ds, 'workers')).toBe(first);
    await write([up('workers', 'w3', { code: 'W-3', name: 'عامل تلاتة', status: 'active', dailyWage: 300 })]);
    const after = await sharedRows(t.ds, 'workers');
    expect(after).not.toBe(first);
    expect(after.map((r) => r.id)).toEqual(['w1', 'w2', 'w3']);
  });

  it('workers list: add, edit and delete show up on the very next read', async () => {
    const names = async () => ((await get('/api/v1/workers')).rows as { id: string; name: string }[]).map((r) => `${r.id}:${r.name}`);
    expect(await names()).toContain('w3:عامل تلاتة');
    await write([up('workers', 'w3', { name: 'عامل تلاتة معدّل' }, await revOf('workers', 'w3'))]);
    expect(await names()).toContain('w3:عامل تلاتة معدّل');
    await write([del('workers', 'w3', await revOf('workers', 'w3'))]);
    expect((await names()).some((x) => x.startsWith('w3:'))).toBe(false);
  });

  it('dailies grid: a new day, an edit and a delete each change the next grid', async () => {
    expect((await gridRow('w1'))!.totalDays).toBe('1');
    expect((await gridRow('w1'))!.totalDays).toBe('1'); // من الكاش
    await write([ATT('a3', 'w1', '2026-03-02', 'مشروع أ', { projectId: 'pA' })]);
    expect((await gridRow('w1'))!.totalDays).toBe('2');
    await write([up('workerAttendance', 'a3', { days: 0.5, status: 'half' }, await revOf('workerAttendance', 'a3'))]);
    expect((await gridRow('w1'))!.totalDays).toBe('1½');
    await write([del('workerAttendance', 'a3', await revOf('workerAttendance', 'a3'))]);
    expect((await gridRow('w1'))!.totalDays).toBe('1');
  });

  it('dailies grid: the cached result of an all-projects user is never served to a project-scoped user', async () => {
    const scoped = (await newUser(t, admin, 'cache-scoped', 'hr', { projectScope: ['pA'] })).token;
    const allRows = (await get('/api/v1/dailies/grid?tab=workers&from=2026-03-01&to=2026-03-31')).rows as { id: string; records: unknown[] }[];
    const scopedRows = (await get('/api/v1/dailies/grid?tab=workers&from=2026-03-01&to=2026-03-31', scoped)).rows as { id: string; records: unknown[] }[];
    expect(allRows.find((r) => r.id === 'w2')?.records.length).toBe(1);
    expect(scopedRows.find((r) => r.id === 'w2')?.records.length ?? 0).toBe(0); // سجل مشروع ب مش ظاهر
    expect((await get('/api/v1/dailies/grid?tab=workers&from=2026-03-01&to=2026-03-31')).rows.find((r: { id: string }) => r.id === 'w2').records.length).toBe(1);
  });

  it('dues table: a payment and its deletion change paid on the next read', async () => {
    const before = await duesRow('w1');
    await write([up('workerPayments', 'pay1', { type: 'pay', scope: 'self', personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-03-05', amount: 120, payKind: 'daily', notes: '' })]);
    expect((await duesRow('w1'))!.paid).toBe(before!.paid + 120);
    await write([del('workerPayments', 'pay1', await revOf('workerPayments', 'pay1'))]);
    expect((await duesRow('w1'))!.paid).toBe(before!.paid);
  });

  it('project cost (by-project, one, comprehensive): a new cost line shows up on the next read', async () => {
    const total = async () => Number((await get('/api/v1/project-cost/by-project')).pA.total);
    const one = async () => Number((await get(`/api/v1/project-cost/one?name=${encodeURIComponent('مشروع أ')}`)).new.total);
    const comp = async () => Number(((await get('/api/v1/project-cost')).rows as { name: string; new: { total: string } }[]).find((r) => r.name === 'مشروع أ')!.new.total);
    const [t0, o0, c0] = [await total(), await one(), await comp()];
    expect([await total(), await one(), await comp()]).toEqual([t0, o0, c0]); // من الكاش
    await write([up('costs', `c${++n}`, { personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 500, item: 'مواصلات', project: 'مشروع أ' })]);
    expect([await total(), await one(), await comp()]).toEqual([t0 + 500, o0 + 500, c0 + 500]);
  });

  it('supplier balances (12.5c, kept per supplier across versions): an invoice, an edit and a payment delete each change only that supplier', async () => {
    const bal = async (sid: string) => ((await get('/api/v1/supplier-payments/balances')) as { supplierId: string; balance: string }[]).find((b) => b.supplierId === sid)!.balance.replace(/\.?0+$/, '');
    await write([up('ledger.suppliers', 'spA', { name: 'مورد أ', openingBalance: 0 }), up('ledger.suppliers', 'spB', { name: 'مورد ب', openingBalance: 0 }),
      up('ledger.invoices', 'iB', { supplierId: 'spB', invoiceNo: 'B-1', date: '2026-03-01', totalInvoice: 700, netInvoice: 700 })]);
    expect([await bal('spA'), await bal('spB')]).toEqual(['0', '700']);
    await write([up('ledger.invoices', 'iA', { supplierId: 'spA', invoiceNo: 'A-1', date: '2026-03-02', totalInvoice: 1000, netInvoice: 1000 })]);
    expect([await bal('spA'), await bal('spB')]).toEqual(['1000', '700']);
    await write([up('ledger.invoices', 'iA', { netInvoice: 1200, totalInvoice: 1200 }, await revOf('ledger.invoices', 'iA'))]);
    expect(await bal('spA')).toBe('1200');
    await write([up('ledger.payments', 'pyA', { supplierId: 'spA', date: '2026-03-03', amount: 200, direction: 'pay' })]);
    expect(await bal('spA')).toBe('1000');
    await write([del('ledger.payments', 'pyA', await revOf('ledger.payments', 'pyA'))]);
    expect([await bal('spA'), await bal('spB')]).toEqual(['1200', '700']);
  });

  it('saves (inside the write lock): rev checks see the latest version, never a cached older one', async () => {
    const D = '/api/v1/dailies';
    const created = await t.http().post(D).set(bearer(admin)).set('Idempotency-Key', `read-cache-key-${++n}`).send({ personType: 'worker', personId: 'w1', date: '2026-03-20', project: 'مشروع أ', days: '1' });
    expect([created.status, created.body.message]).toEqual([201, undefined]);
    const id = created.body.id as string;
    const rev1 = await revOf('workerAttendance', id);
    await t.http().get('/api/v1/dailies/grid?tab=workers&from=2026-03-01&to=2026-03-31').set(bearer(admin)).expect(200); // الكاش فيه النسخة دي
    // كتابة من مكان تاني (المزامنة) بعد ما الكاش اتملى
    await write([up('workerAttendance', id, { notes: 'من المزامنة' }, rev1)]);
    const rev2 = await revOf('workerAttendance', id);
    expect(rev2).toBe(rev1 + 1);
    // الحفظ بالنسخة القديمة لازم يترفض (لو كان شايف الكاش القديم كان هيقبلها ويضيّع تعديل المزامنة)
    expect((await t.http().patch(`${D}/${id}`).set(bearer(admin)).send({ rev: rev1, personType: 'worker', personId: 'w1', date: '2026-03-20', project: 'مشروع أ', days: '1', notes: 'قديم' })).status).toBe(409);
    // وبالنسخة الجديدة يتقبل، وتعديل المزامنة مايضيعش في الحفظ اللي بعده
    const ok = await t.http().patch(`${D}/${id}`).set(bearer(admin)).send({ rev: rev2, personType: 'worker', personId: 'w1', date: '2026-03-20', project: 'مشروع أ', days: '0.5', status: 'half', notes: 'من المزامنة' }).expect(200);
    expect([ok.body.rev, ok.body.notes, ok.body.days]).toEqual([rev2 + 1, 'من المزامنة', 0.5]);
    expect((await gridRow('w1'))!.records.length).toBe(2);
  });

  it('a save never waits for a read that started outside it (that read may itself be waiting for a free connection)', async () => {
    await write([up('workers', 'w9', { code: 'W-9', name: 'عامل تسعة', status: 'active', dailyWage: 300 })]);
    const real = t.ds.manager.query.bind(t.ds.manager);
    let free!: () => void; const gate = new Promise<void>((r) => { free = r; });
    const spy = jest.spyOn(t.ds.manager, 'query').mockImplementation((async (sql: string, params?: unknown[]) => { await gate; return real(sql, params); }) as typeof t.ds.manager.query);
    const outside = sharedRows(t.ds, 'workers'); // قراية برّه الحفظ عرفت النسخة، ولسه مستنية اتصال
    try {
      for (let i = 0; i < 100 && !spy.mock.calls.length; i++) await new Promise((r) => setTimeout(r, 20));
      expect(spy).toHaveBeenCalled();
      const save = t.ds.transaction(async (em) => { markFreshTx(em); try { return (await sharedRows(t.ds, 'workers', em)).map((r) => r.id); } finally { unmarkFreshTx(em); } });
      expect(await Promise.race([save, new Promise((r) => setTimeout(() => r('stuck'), 5000))])).toEqual(['w1', 'w2', 'w9']);
    } finally { free(); spy.mockRestore(); }
    expect((await outside).map((r) => r.id)).toEqual(['w1', 'w2', 'w9']);
    expect((await sharedRows(t.ds, 'workers')).map((r) => r.id)).toEqual(['w1', 'w2', 'w9']);
    await write([del('workers', 'w9', await revOf('workers', 'w9'))]);
  });

  it('incremental refresh (changes only) always equals a full reload: insert, edit, delete, restore, batches', async () => {
    const full = async (c: string) => (await t.ds.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY created_at, id`, [c])) as { id: string; data: unknown; rev: number }[];
    const C = 'departments';
    await write([up(C, 'd-seed', { name: 'بذرة' })]);
    await sharedRows(t.ds, C); // الكاش فيه نسخة
    let seed = 7;
    const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % k; };
    const live = new Set<string>(['d-seed']), dead = new Set<string>();
    let restores = 0;
    resetRowCacheStats();
    for (let step = 0; step < 40; step++) {
      const batch: Record<string, unknown>[] = [];
      for (let j = 0, n2 = 1 + rnd(3); j < n2; j++) {
        const op = rnd(4), pick = (xs: Set<string>) => [...xs][rnd(xs.size)];
        if (op === 0 || !live.size) { const id = `d${step}-${j}`; if (!batch.some((b) => b.id === id)) { batch.push(up(C, id, { name: `قسم ${step}` })); live.add(id); } }
        else if (op === 1) { const id = pick(live); if (!batch.some((b) => b.id === id)) batch.push(up(C, id, { name: `تعديل ${step}` }, await revOf(C, id))); }
        else if (op === 2) { const id = pick(live); if (!batch.some((b) => b.id === id)) { batch.push(del(C, id, await revOf(C, id))); live.delete(id); dead.add(id); } }
        else if (dead.size) { const id = pick(dead); if (!batch.some((b) => b.id === id)) { batch.push(up(C, id, { name: `استرجاع ${step}` })); dead.delete(id); live.add(id); restores++; } } // الاسترجاع بـ baseRev 0
      }
      if (batch.length) await write(batch);
      const cachedRows = await sharedRows(t.ds, C);
      expect(cachedRows.map((r) => [r.id, r.rev, r.data])).toEqual((await full(C)).map((r) => [r.id, r.rev, r.data]));
    }
    expect(restores).toBeGreaterThan(3);
    expect(rowCacheStats().deltas).toBeGreaterThan(20); // فعلًا اتحدّث بالتغييرات مش بتحميل كامل
    // حالة صريحة: استرجاع سجل من النص بيتنقل لآخر الترتيب (created_at بيتجدد) — في الاستعلام الكامل وفي الكاش
    await write([up(C, 'r-a', { name: 'أ' }), up(C, 'r-b', { name: 'ب' })]);
    await write([up(C, 'r-c', { name: 'ج' })]);
    await sharedRows(t.ds, C);
    await write([del(C, 'r-a', await revOf(C, 'r-a'))]);
    await write([up(C, 'r-a', { name: 'أ راجع' })]); // استرجاع من غير قراية في النص: الكاش لسه فيه السجل في مكانه القديم
    const ids = (await sharedRows(t.ds, C)).map((r) => r.id);
    expect((await full(C)).map((r) => r.id)).toEqual(ids);
    expect(ids[ids.length - 1]).toBe('r-a');
  });
});
