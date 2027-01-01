import { ageText, docsOf, findLine, findParty, inBucket, lentOf, linesOf, OpenDoc, openText, partiesOf, totalsOf } from './open-parties';

/** «علينا» و«لنا»: سطر واحد لكل جهة، وأرقامه من مستنداته المفتوحة بالظبط */
describe('open parties: one row for each party', () => {
  const doc = (x: Partial<OpenDoc>): OpenDoc => ({ group: 'suppliers', kind: 'supplier', kindLabel: 'فاتورة مورد', partyId: 's1', partyName: 'مصنع الحديد', partyCode: 'SUP-01', project: null, ref: 'F-1', date: '2026-10-01', amount: '100.000000', age: 107, bucket: 'over', action: { type: 'supplier-payment', supplierId: 's1', invoiceId: 'i1' }, ...x });
  const person = (id: string, personType: string, amount: string, parts: { bucket: string; amount: string }[]): OpenDoc =>
    doc({ group: 'people', kind: personType, partyId: id, partyName: id, partyCode: 'W-1', ref: 'W-1', amount, age: 61, bucket: 'd90', parts, action: { type: 'dues', personType, personId: id } });
  const cert = (ref: string, amount: string, more: Partial<OpenDoc> = {}) => doc({ group: 'clients', kind: 'certificate', kindLabel: 'مستخلص عميل', partyId: 'c1', partyName: 'شركة النيل', partyCode: 'C-1', ref, amount, action: { type: 'client-collection', customerId: 'c1', certificateId: ref }, ...more });
  const kept = (ref: string, amount: string, more: Partial<OpenDoc> = {}) => cert(ref, amount, { group: 'retention', kind: 'retention', kindLabel: 'محتجز ضمان أعمال', held: true, action: { type: 'retention', customerId: 'c1' }, ...more });
  const lent = (id: string, personType: string, advance: string, amount: string): OpenDoc => doc({ group: 'advances', kind: personType, kindLabel: 'سلفة', partyId: id, partyName: id, partyCode: id, ref: id, amount, advance, age: 5, bucket: 'd30', parts: Number(amount) ? [{ bucket: 'd30', amount }] : [], action: { type: 'dues-refund', personType, personId: id } });

  it('gathers the invoices of a supplier in one row, oldest first, and keeps every other party apart', () => {
    const rows = partiesOf([doc({}), doc({ partyId: 's2', partyName: 'أسمنت', ref: 'C-1', age: 80, bucket: 'd90', action: { type: 'supplier-payment', supplierId: 's2' } }), doc({ ref: 'F-2', age: 40, bucket: 'd60', amount: '50.250000' }),
      // نفس الاسم ونفس الرقم في نوع تاني: جهة تانية
      doc({ group: 'assets', kind: 'asset', ref: 'FA-1', action: { type: 'asset-payment', assetId: 'a1' } })]);
    expect(rows.map((r) => [r.name, r.label, r.type, r.docs.map((d) => d.ref), inBucket(r)])).toEqual([
      ['مصنع الحديد', 'مورد', 'supplier', ['F-1', 'F-2'], 150_250000n], ['أسمنت', 'مورد', 'supplier', ['C-1'], 100_000000n], ['مصنع الحديد', 'مورد أصل ثابت', 'asset', ['FA-1'], 100_000000n]]);
  });

  it('gathers credit expenses by the name of the creditor, because each one is a document of its own', () => {
    const rows = partiesOf(['x1', 'x2', 'x3'].map((id, i) => doc({ group: 'expenses', kind: 'expense', partyId: id, partyName: i < 2 ? 'مكتب الشحن' : 'شركة النظافة', ref: id, action: { type: 'expense-payment', expenseId: id } })));
    expect(rows.map((r) => [r.name, r.label, r.docs.length])).toEqual([['مكتب الشحن', 'مصروف آجل', 2], ['شركة النظافة', 'مصروف آجل', 1]]);
  });

  it('drops a person owed less than half a piastre', () => {
    const rows = partiesOf([person('w1', 'worker', '0.004000', [{ bucket: 'd30', amount: '0.004000' }]), person('w2', 'supervisor', '0.005000', [{ bucket: 'd30', amount: '0.005000' }])]);
    expect(rows.map((r) => [r.name, r.label, r.type])).toEqual([['w2', 'مشرف', 'people']]);
  });

  it('the money a client holds as a guarantee is in his row: due, held and the whole', () => {
    const docs = docsOf({ rows: [cert('CC-1', '1000.000000'), cert('CC-2', '500.000000', { age: 40, bucket: 'd60' })], held: [kept('CC-1', '200.000000'), kept('CC-2', '50.000000'), kept('CC-9', '30.000000', { partyId: 'c2', partyName: 'الواحة' })].map(({ held: _, ...d }) => d) });
    const ps = partiesOf(docs), of = (b: string) => ps.map((p) => inBucket(p, b));
    expect(ps.map((p) => [p.name, p.label, p.type])).toEqual([['شركة النيل', 'عميل', 'client'], ['الواحة', 'عميل', 'client']]);
    expect([of('due'), of('held'), of('')]).toEqual([[1500_000000n, 0n], [250_000000n, 30_000000n], [1750_000000n, 30_000000n]]);
    // الأعمار للمستحق بس: المحتجز مش متأخر
    expect([of('over'), of('d60')]).toEqual([[1000_000000n, 0n], [500_000000n, 0n]]);
    expect(totalsOf(ps)).toEqual({ total: '1780.00', due: '1500.00', held: '280.00', d30: '0.00', d60: '500.00', d90: '0.00', over: '1000.00' });
  });

  it('the same for a subcontractor: what may be paid now and what is kept from him', () => {
    const sub = (type: string, amount: string, more: Partial<OpenDoc> = {}) => doc({ group: 'subs', kind: 'sub', partyId: 'b1', partyName: 'مقاول أول', ref: 'SC-1', amount, action: { type, subcontractorId: 'b1', projectId: 'p1' }, ...more });
    const [p, ...rest] = partiesOf([sub('sub-payment', '1800.000000'), sub('sub-retention', '200.000000', { kind: 'retention', held: true })]);
    expect([p.label, p.type, inBucket(p, 'due'), inBucket(p, 'held'), openText(p), rest.length]).toEqual(['مقاول باطن', 'sub', 1800_000000n, 200_000000n, 'SC-1', 0]);
  });

  it('money paid ahead comes back to us: a supplier, a subcontractor, and a client on the other side', () => {
    const rows = partiesOf([doc({ group: 'prepaid', kind: 'prepaid', ref: 'SP-1', action: { type: 'supplier-refund', supplierId: 's1', paymentId: 'x1' } }), doc({ group: 'prepaid', kind: 'prepaid', ref: 'SP-2', action: { type: 'supplier-refund', supplierId: 's1', paymentId: 'x2' } }),
      doc({ group: 'prepaid', kind: 'materials', kindLabel: 'خامات زيادة عن المستحق', partyId: 'b1', partyName: 'مقاول أول', ref: '—', date: '1900-01-01', action: { type: 'sub-refund', subcontractorId: 'b1', paymentId: null } }),
      doc({ group: 'clientAdvances', kind: 'client-advance', partyId: 'c1', partyName: 'شركة النيل', ref: 'COL-1', action: { type: 'client-credit', customerId: 'c1' } })]);
    expect(rows.map((r) => [r.name, r.label, r.type, openText(r)])).toEqual([['مصنع الحديد', 'مورد', 'supplierBack', 'دفعتين مقدمتين'], ['مقاول أول', 'مقاول باطن', 'subBack', 'خامات زيادة عن المستحق'], ['شركة النيل', 'عميل', 'credit', 'COL-1']]);
  });

  it('a person we lent: only what is over his dues is counted in the general list; the whole advance has its own list', () => {
    const docs = [lent('w1', 'worker', '600.000000', '250.000000'), lent('e1', 'employee', '400.000000', '0.000000'), lent('m1', 'equipment', '0.000000', '80.000000'), lent('w9', 'driver', '0.004000', '0.000000')];
    expect(partiesOf(docs).map((r) => [r.key, r.label, r.type, inBucket(r), openText(r)])).toEqual([['worker:w1', 'عامل', 'advance', 250_000000n, 'سلفة مفتوحة'], ['equipment:m1', 'معدة مؤجرة', 'advance', 80_000000n, 'صرف زيادة عن مستحقه']]);
    // [رصيد السلفة، هتتخصم من مستحقاته، الباقي عليه]
    expect(lentOf(docs).map((r) => [r.party.key, r.party.label, r.advance, r.deduct, r.left])).toEqual([['worker:w1', 'عامل', 600_000000n, 350_000000n, 250_000000n], ['employee:e1', 'موظف', 400_000000n, 400_000000n, 0n], ['equipment:m1', 'معدة مؤجرة', 0n, 0n, 80_000000n]]);
  });

  it('shows only what falls in the chosen age, and splits the balance of a person over its ages', () => {
    const [s, w] = partiesOf([doc({}), doc({ ref: 'F-2', age: 40, bucket: 'd60', amount: '50.250000' }), person('w1', 'worker', '900.000000', [{ bucket: 'd90', amount: '600.000000' }, { bucket: 'd30', amount: '300.000000' }])]);
    expect([inBucket(s, 'd60'), inBucket(s, 'd30'), inBucket(w, 'd90'), inBucket(w, 'd30'), inBucket(w)]).toEqual([50_250000n, 0n, 600_000000n, 300_000000n, 900_000000n]);
    expect(totalsOf([s, w])).toEqual({ total: '1050.25', due: '1050.25', held: '0.00', d30: '300.00', d60: '50.25', d90: '600.00', over: '100.00' });
  });

  it('says what is open in words: the number of one document, or how many there are', () => {
    const of = (n: number, x: Partial<OpenDoc> = {}) => openText(partiesOf(Array.from({ length: n }, (_, i) => doc({ ref: `F-${i + 1}`, ...x })))[0]);
    expect([of(1), of(2), of(3), of(11)]).toEqual(['F-1', 'فاتورتين', '3 فواتير', '11 فاتورة']);
    expect(openText(partiesOf([cert('CC-1', '1'), cert('CC-2', '1')])[0])).toBe('مستخلصين');
    // المستخلص اللي عليه مستحق ومحتجز مستند واحد، مش اتنين
    expect(openText(partiesOf([cert('CC-1', '1'), cert('CC-2', '1'), cert('CC-3', '1'), kept('CC-1', '1'), kept('CC-2', '1'), kept('CC-3', '1')])[0])).toBe('3 مستخلصات');
    expect(openText(partiesOf([doc({ kind: 'opening', ref: '—' })])[0])).toBe('رصيد افتتاحي');
    // أنواع مختلفة لنفس الجهة
    expect(openText(partiesOf([doc({}), doc({ kind: 'opening', ref: '—' })])[0])).toBe('مستندين');
    // مع اختيار شريحة: عدد اللي فيها بس
    expect(openText(partiesOf([doc({}), doc({ ref: 'F-2', bucket: 'd60' })])[0], 'd60')).toBe('F-2');
  });

  it('gives the age of the oldest amount; a person has an age range, and an opening balance has no age', () => {
    const at = (age: number, x: Partial<OpenDoc> = {}) => ageText(partiesOf([doc({ age, bucket: 'd30', ...x })])[0]);
    expect([at(0), at(1), at(3), at(10), at(11), at(107)]).toEqual(['0 يوم', '1 يوم', '3 أيام', '10 أيام', '11 يوم', '107 يوم']);
    expect(at(46000, { kind: 'opening', date: '1900-01-01' })).toBe('رصيد افتتاحي');
    expect(ageText(partiesOf([person('w1', 'worker', '900.000000', [{ bucket: 'd90', amount: '600.000000' }, { bucket: 'd30', amount: '300.000000' }])])[0])).toBe('61-90 يوم');
    expect(ageText(partiesOf([doc({ age: 107 }), doc({ age: 40, bucket: 'd60' })])[0], 'd60')).toBe('40 يوم');
    // المستحق هو اللي بيكبر: المحتجز القديم مابيخلّيش الجهة متأخرة، إلا لو مفيش غيره
    expect([ageText(partiesOf([cert('CC-2', '1', { age: 12 }), kept('CC-1', '1', { age: 300 })])[0]), ageText(partiesOf([kept('CC-1', '1', { age: 300 })])[0])]).toEqual(['12 يوم', '300 يوم']);
  });

  it('lists the documents one by one; a person by the ages of the balance, with no invented dates', () => {
    const of = (docs: OpenDoc[], bucket = '') => linesOf(docs, bucket).map((x) => [x.party.name, x.kind, x.ref, x.date, x.age, x.amount]);
    const s = [doc({ kind: 'opening', kindLabel: 'رصيد افتتاحي', ref: '—', date: '1900-01-01', age: 46000, amount: '7.000000' }), doc({ ref: 'F-2', age: 40, bucket: 'd60' })];
    expect(of(s)).toEqual([['مصنع الحديد', 'رصيد افتتاحي', 'رصيد افتتاحي', '', '', '7.000000'], ['مصنع الحديد', 'فاتورة مورد', 'F-2', '2026-10-01', '40 يوم', '100.000000']]);
    expect(of(s, 'd60').map((x) => x[2])).toEqual(['F-2']);
    expect(of([person('w1', 'worker', '900.000000', [{ bucket: 'd90', amount: '600.000000' }, { bucket: 'd30', amount: '300.000000' }])]).map((x) => x.slice(2))).toEqual([['باقي مستحقاته', '', '61-90 يوم', '600.000000'], ['باقي مستحقاته', '', '0-30 يوم', '300.000000']]);
    // المحتجز سطر لوحده باسمه حتى لو رصيد افتتاحي، واللي سلفته متغطّية مالوش سطر
    expect(of([cert('CC-1', '10.000000'), kept('—', '4.000000', { kind: 'opening', kindLabel: 'رصيد افتتاحي', date: '1900-01-01' }), lent('e1', 'employee', '400.000000', '0.000000')]).map((x) => x.slice(1))).toEqual([['مستخلص عميل', 'CC-1', '2026-10-01', '107 يوم', '10.000000'], ['محتجز ضمان أعمال', 'رصيد افتتاحي', '', '', '4.000000']]);
    expect(of([cert('CC-1', '10.000000'), kept('CC-1', '4.000000')], 'held').map((x) => x[5])).toEqual(['4.000000']);
  });

  it('finds a party by its name, its code or the number of any open document, whatever the spelling', () => {
    const docs = [doc({ partyName: 'شركة الأمانة' }), doc({ partyName: 'شركة الأمانة', ref: 'UI-T-008' })], [p] = partiesOf(docs);
    expect(['الامانه', 't-008', ' ', 'أمان', 'sup-01', 'النيل'].map((q) => findParty(p, q))).toEqual([true, true, true, true, true, false]);
    // في التفصيل: رقم المستند بيجيب سطره بس، واسم الجهة بيجيب كل سطورها
    expect(['الامانه', 't-008', 'sup-01', 'f-1', 'النيل'].map((q) => linesOf(docs).filter((l) => findLine(l, q)).map((l) => l.ref))).toEqual([['F-1', 'UI-T-008'], ['UI-T-008'], ['F-1', 'UI-T-008'], ['F-1'], []]);
  });
});
