import { cancelCall, cancelledText, cancelText, LogRow, Paper, paperFields, printPaper, stateText } from './payment-paper';

const row = (sourceType: string, more: Partial<LogRow> = {}): LogRow => ({ part: 'suppliers', kind: 'supplier', kindLabel: 'دفعة لمورد', direction: 'out', sourceType, sourceId: 'x1', sourceParentId: null, code: 'PV-2027-00001', date: '2027-01-05', partyType: 'supplier', partyId: 's1', partyName: 'حديد',
  method: 'نقدي', treasuryName: 'الخزنة الرئيسية', ref: '', amount: '1000.000000', fee: '0.000000', state: '', reason: '', cancelledAt: '', cancel: true, ...more });
const paper = (sourceType: string, more: Partial<LogRow> = {}, rest: Partial<Paper> = {}): Paper => ({ row: row(sourceType, more), total: more.amount ?? '1000.000000', deducted: '', docs: [{ label: 'فاتورة', ref: 'F-1', amount: '1000.000000' }], extra: [], notes: '', chequeBank: '', chequeDue: '', projectName: '', rev: 3, createdBy: 'منى', createdAt: '2027-01-05',
  journals: [], can: { cancel: true, link: false, edit: false, classify: false }, files: null, ...rest });
const posted = { id: 'j1', number: 'JV-2027-00001', date: '2027-01-05', status: 'posted', statusLabel: 'مرحّل', reversal: false };

describe('cancelling from the log', () => {
  it('each paper is cancelled by the path of its own kind, with the reason', () => {
    const call = (type: string, parent: string | null = null) => cancelCall(paper(type, { sourceParentId: parent }), ' غلط ', '2027-01-09');
    expect(call('client-collection')).toEqual({ url: '/api/v1/client-collections/x1/cancel', body: { reason: 'غلط' } });
    expect(call('supplier-payment')).toEqual({ url: '/api/v1/supplier-payments/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('worker-payment')).toEqual({ url: '/api/v1/dues/pay/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('worker-refund')).toEqual({ url: '/api/v1/dues/pay/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('subcontractor-payment')).toEqual({ url: '/api/v1/subcontractors/payments/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('asset-payment')).toEqual({ url: '/api/v1/fixed-assets/payments/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('asset-acquisition')).toEqual({ url: '/api/v1/fixed-assets/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('expense-item')).toEqual({ url: '/api/v1/general-expenses/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('expense-payment', 'g1')).toEqual({ url: '/api/v1/general-expenses/g1/payments/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('revenue-invoice')).toEqual({ url: '/api/v1/revenue-invoices/x1/cancel', body: { rev: 3, reason: 'غلط' } });
    expect(call('voucher')).toEqual({ url: '/api/v1/gl/journals/x1/reverse', body: { date: '2027-01-09', reason: 'غلط' } });
  });

  it('says what will happen to the money, the party and the entry before doing it', () => {
    expect(cancelText(paper('supplier-payment', {}, { journals: [posted] }))).toBe('المبلغ 1,000.00 هيرجع لـ الخزنة الرئيسية، والمستحق لـ حديد هيزيد بنفس المبلغ. قيدها المرحّل هيتعكس بقيد جديد، والاتنين بيفضلوا محفوظين.');
    expect(cancelText(paper('supplier-payment', { method: 'شيك', ref: '77' }, { total: '1200.000000', docs: [{ label: 'فاتورة', ref: 'F-1', amount: '1000.000000' }, { label: 'فاتورة', ref: 'F-2', amount: '200.000000' }] })))
      .toBe('السند على 2 بنود وهيتلغي كله. الشيك 1,200.00 هيخرج من الشيكات الصادرة، والمستحق لـ حديد هيزيد بنفس المبلغ.');
    expect(cancelText(paper('client-collection', { direction: 'in', partyName: 'النيل' }))).toBe('المبلغ 1,000.00 هيخرج من الخزنة الرئيسية، والمستحق على النيل هيزيد بنفس المبلغ.');
    expect(cancelText(paper('client-collection', { direction: 'in', partyName: 'النيل', method: 'دفعة مقدمة' }))).toBe('المبلغ 1,000.00 هيخرج من الخزنة الرئيسية، والدفعة المقدمة اللي لـ النيل عندنا هتقل بنفس المبلغ.');
    expect(cancelText(paper('worker-payment', { kind: 'advance', partyName: 'علي', fee: '15.000000' }))).toBe('المبلغ 1,000.00 هيرجع لـ الخزنة الرئيسية ومعاه عمولة البنك 15.00، والسلفة اللي على علي هتقل بنفس المبلغ.');
    expect(cancelText(paper('worker-payment', { kind: 'dues', partyName: 'علي' }, { deducted: '200.000000', journals: [posted] }))).toBe('المبلغ 1,000.00 هيرجع لـ الخزنة الرئيسية، والباقي لـ علي هيزيد بنفس المبلغ. والـ 200.00 اللي اتخصمت من سلفته هترجع سلفة مفتوحة عليه. قيدها المرحّل هيتعكس بقيد جديد، والاتنين بيفضلوا محفوظين.');
    // فلوس كانت راجعة لنا: إلغاؤها بيرجّعها عليه
    expect(cancelText(paper('worker-refund', { kind: 'advance-back', direction: 'in', partyName: 'علي' }))).toBe('المبلغ 1,000.00 هيخرج من الخزنة الرئيسية، والسلفة اللي على علي هتزيد بنفس المبلغ.');
    expect(cancelText(paper('worker-refund', { kind: 'dues-back', direction: 'in', partyName: 'علي' }))).toBe('المبلغ 1,000.00 هيخرج من الخزنة الرئيسية، والزيادة اللي على علي هترجع بنفس المبلغ.');
    expect(cancelText(paper('subcontractor-payment', { kind: 'sub-back', direction: 'in', partyName: 'مقاول' }))).toBe('المبلغ 1,000.00 هيخرج من الخزنة الرئيسية، والدفعة المقدمة اللي عند مقاول هتزيد بنفس المبلغ.');
    expect(cancelText(paper('subcontractor-payment', { kind: 'sub', partyName: 'مقاول' }))).toBe('المبلغ 1,000.00 هيرجع لـ الخزنة الرئيسية، والباقي لـ مقاول هيزيد بنفس المبلغ.');
    expect(cancelText(paper('asset-acquisition', { partyName: 'حفار' }))).toBe('المبلغ 1,000.00 هيرجع لـ الخزنة الرئيسية، والأصل نفسه هيتلغي من سجل الأصول.');
    expect(cancelText(paper('voucher', {}, { journals: [posted] }))).toBe('السند ده مرحّل: الإلغاء بيعمل له قيد عكسي بالتاريخ ده، ومفعوله بيبدأ لما القيد يتعتمد من «القيود اليومية».');
  });

  it('and what happened after it', () => {
    expect(cancelledText(paper('supplier-payment', {}, { journals: [posted] }))).toBe('اتلغت الحركة PV-2027-00001: دفعة لمورد 1,000.00 — حديد، وقيدها اتعكس');
    expect(cancelledText(paper('worker-payment', { code: '', kindLabel: 'صرف مستحقات', partyName: 'علي' }))).toBe('اتلغت الحركة: صرف مستحقات 1,000.00 — علي');
    expect(cancelledText(paper('voucher'))).toBe('اتعمل قيد عكسي للسند PV-2027-00001، ومستني الاعتماد من «القيود اليومية»');
  });
});

describe('the paper of one movement', () => {
  const full = paper('supplier-payment', { method: 'شيك', ref: '77', state: 'pending', fee: '5.000000' }, { chequeBank: 'بنك مصر', chequeDue: '2027-02-01', projectName: 'برج 1', notes: 'ملحوظة', extra: [{ label: 'أمر شراء', value: 'PO-9' }] });
  it('lists only what it has, in one order for the screen and the print', () => {
    expect(paperFields(full)).toEqual([['المستند', 'PV-2027-00001'], ['التاريخ', '5/1/2027'], ['النوع', 'دفعة لمورد'], ['الطرف', 'حديد'], ['طريقة الدفع', 'شيك'], ['الخزنة / البنك', 'الخزنة الرئيسية'], ['رقم الشيك', '77'], ['البنك المسحوب عليه', 'بنك مصر'], ['استحقاق الشيك', '1/2/2027'],
      ['عمولة بنكية', '5.00'], ['المشروع', 'برج 1'], ['أمر شراء', 'PO-9'], ['الحالة', 'شيك لسه ما اتصرفش'], ['سجّلها', 'منى — 5/1/2027']]);
    expect(paperFields(paper('worker-payment', { code: '', state: 'cancelled', reason: 'مكررة', cancelledAt: '2027-01-07' }, { createdBy: '' })).slice(-2)).toEqual([['الحالة', 'ملغية يوم 7/1/2027'], ['سبب الإلغاء', 'مكررة']]);
  });
  it('prints as a receipt or a payment voucher with its lines and the amount', () => {
    const d = printPaper(full);
    expect([d.title, d.subtitle, d.signatures]).toEqual(['سند صرف', 'دفعة لمورد — PV-2027-00001', ['المستلم', 'المحاسب']]);
    expect(d.fields.slice(-3)).toEqual([['المبلغ', '1,000.00 ج.م'], ['فاتورة F-1', '1,000.00'], ['ملاحظات', 'ملحوظة']]);
    expect(printPaper(paper('client-collection', { direction: 'in', state: 'cancelled' })).title).toBe('سند قبض (ملغي)');
  });
  it('one word for the state', () => { expect((['', 'pending', 'bounced', 'cancelled', 'waiting'] as const).map((state) => stateText(row('client-collection', { direction: 'in', state })))).toEqual(['تم', 'شيك لسه ما اتحصّلش', 'شيك مرتد', 'ملغية', 'بانتظار الاعتماد']); });
});
