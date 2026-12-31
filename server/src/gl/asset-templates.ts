import { Money } from '../common/money';
import type { J } from './gl-rules';
import { outLines } from './payment-lines';
import type { Built, PostCtx, Template, TLine } from './posting-templates';

/** قوالب الدفعة 5: شراء الأصل، وإهلاك الشهر، وبيع/استبعاد الأصل، والحركات المالية لخطابات الضمان */
const s = (v: unknown) => String(v ?? '').trim();
const m = (v: unknown) => Money.of(s(v) || '0').round();
const pos = (x: Money) => x.cmp('0') > 0;
export const ASSET_CATEGORIES = ['buildings', 'equipment', 'vehicles', 'furniture', 'tools'] as const;
const ASSET_KEYS = ASSET_CATEGORIES.map((c) => `asset.${c}`), ACCUM_KEYS = ASSET_CATEGORIES.map((c) => `asset.accum_${c}`);
const line = (key: string, side: 'debit' | 'credit', amount: Money, description: string, cc?: string | null): TLine[] => (pos(amount) ? [{ key, cc: cc ?? null, [side]: amount, description }] : []);
/** سطر الخزنة؛ خزنة مش معروفة = الحساب null والمحرك بيتخطّى المستند بسبب واضح */
const cash = (ctx: PostCtx, treasuryId: unknown, side: 'debit' | 'credit', amount: Money, description: string): TLine[] =>
  (pos(amount) ? [{ accountId: ctx.treasuryAccount(s(treasuryId)) ?? 'treasury', [side]: amount, description }] : []);

export const ASSET_ACQUISITION_TEMPLATE: Template = {
  docType: 'asset-acquisition', version: 1, label: 'شراء أصل ثابت', source: 'الأصول الثابتة',
  spec: ['مدين: حساب الأصل حسب فئته (1111..1115) بتكلفة الاقتناء', 'دائن: الخزنة أو البنك، أو 2216 دائنو شراء أصول ثابتة لو آجل (بالمورد)', 'الأصل المسجّل كرصيد افتتاحي مالوش قيد (داخل في الأرصدة الافتتاحية)'],
  keys: [...ASSET_KEYS, 'ap.assets'],
  build: (d, ctx): Built | { skip: string } => {
    const cost = m(d.cost), text = `شراء أصل ${s(d.code)} — ${s(d.name)}`;
    if (!pos(cost)) return { skip: 'تكلفة الأصل صفر' };
    const credit: TLine[] = d.fund === 'credit' ? [{ key: 'ap.assets', credit: cost, description: text, party: { type: 'supplier', id: s(d.supplierId) } }] : cash(ctx, d.treasuryId, 'credit', cost, text);
    return { date: s(d.date), description: text, lines: [...line(`asset.${s(d.category)}`, 'debit', cost, text), ...credit] };
  },
};

export const ASSET_DEPRECIATION_TEMPLATE: Template = {
  docType: 'asset-depreciation', version: 1, label: 'إهلاك الأصول الشهري', source: 'تشغيل الإهلاك',
  spec: ['مدين: 5136 إهلاك معدات المواقع للأصول اللي مركزها مشروع أو أسطول المعدات، و6311 إهلاك الأصول الثابتة لغير كده — بمركز تكلفة الأصل', 'دائن: مجمع الإهلاك المقابل للفئة (1121..1125)', 'التاريخ = آخر يوم في الشهر'],
  keys: [...ACCUM_KEYS, 'cost.depreciation', 'expense.depreciation'],
  build: (d): Built | { skip: string } => {
    const rows = (Array.isArray(d.lines) ? d.lines : []) as J[], text = `إهلاك شهر ${s(d.month)} — ${s(d.code)}`;
    const dr = new Map<string, { side: string; cc: string; sum: Money }>(), cr = new Map<string, Money>();
    for (const r of rows) {
      const k = `${s(r.side)}|${s(r.costCenterId)}`, a = m(r.amount);
      dr.set(k, { side: s(r.side), cc: s(r.costCenterId), sum: (dr.get(k)?.sum ?? Money.zero()).plus(a) });
      cr.set(s(r.category), (cr.get(s(r.category)) ?? Money.zero()).plus(a));
    }
    if (!dr.size) return { skip: 'مفيش أقساط إهلاك' };
    return { date: s(d.date), description: text, lines: [...[...dr.values()].flatMap((x) => line(x.side === 'ops' ? 'cost.depreciation' : 'expense.depreciation', 'debit', x.sum, text, x.cc)),
      ...[...cr].flatMap(([c, sum]) => line(`asset.accum_${c}`, 'credit', sum, text))] };
  },
};

export const ASSET_DISPOSAL_TEMPLATE: Template = {
  docType: 'asset-disposal', version: 1, label: 'بيع / استبعاد أصل ثابت', source: 'الأصول الثابتة',
  spec: ['مدين: مجمع إهلاك الأصل كله + المتحصل في الخزنة أو البنك + 6511 خسائر بيع أصول لو المتحصل أقل من صافي القيمة الدفترية', 'دائن: حساب الأصل بتكلفته + 4211 أرباح بيع أصول لو المتحصل أكبر'],
  keys: [...ASSET_KEYS, ...ACCUM_KEYS, 'income.asset_sale', 'expense.asset_loss'],
  build: (d, ctx): Built | { skip: string } => {
    const cost = m(d.cost), acc = m(d.accumulated), got = m(d.proceeds), diff = got.minus(cost.minus(acc)), text = `${s(d.kind)} أصل ${s(d.assetCode)} — ${s(d.name)}`;
    return { date: s(d.date), description: text, lines: [...line(`asset.accum_${s(d.category)}`, 'debit', acc, text), ...cash(ctx, d.treasuryId, 'debit', got, text),
      ...line('expense.asset_loss', 'debit', diff.neg(), text, s(d.costCenterId) || ctx.adminCc), ...line(`asset.${s(d.category)}`, 'credit', cost, text), ...line('income.asset_sale', 'credit', diff, text)] };
  },
};

export const ASSET_PAYMENT_TEMPLATE: Template = {
  docType: 'asset-payment', version: 2, label: 'سداد مورد أصل ثابت', source: 'سداد التزامات شراء الأصول',
  spec: ['مدين: 2216 دائنو شراء أصول ثابتة (بالمورد)', 'دائن: الخزنة أو البنك المختار، أو «أوراق الدفع» (2214) لو الدفع بشيك لحد ما البنك يصرفه', 'عمولة التحويل البنكي (لو فيه): مدين عمولات بنكية (6124) على الإدارة العامة / دائن البنك في سطر لوحده'],
  keys: ['ap.assets', 'cheques.payable', 'expense.bank_charges'],
  build: (d, ctx): Built | { skip: string } => {
    const amount = m(d.amount), text = `سداد ${s(d.code)} — ${s(d.supplierName)}${s(d.assetCode) ? ` عن أصل ${s(d.assetCode)} ${s(d.assetName)}` : ' من الرصيد الافتتاحي'}`;
    const party = { type: 'supplier', id: s(d.supplierId) };
    return { date: s(d.date), description: text, lines: [{ key: 'ap.assets', debit: amount, description: text, party }, ...outLines(d, ctx, { accountId: ctx.treasuryAccount(s(d.treasuryId)) ?? 'treasury' }, amount, text, party)] };
  },
};

/** حساب الغطاء والعمولة لخطاب الضمان: المناقصة 1251 و6124، وغيرها 1245 و5161 (والعمولة من غير مشروع = 6124 على الإدارة) */
export const coverKey = (tender: unknown) => (tender ? 'guarantees.tender' : 'guarantees.cash_cover');
export const feesKey = (tender: unknown, projectId: unknown) => (!tender && s(projectId) ? 'cost.guarantee_fees' : 'expense.bank_charges');
const KIND: Record<string, string> = { issue: 'إصدار', renew: 'تمديد', release: 'استرداد غطاء', seize: 'مصادرة', liquidate: 'تسييل' };

export const GUARANTEE_EVENT_TEMPLATE: Template = {
  docType: 'guarantee-event', version: 1, label: 'حركات خطابات الضمان', source: 'خطابات الضمان',
  spec: ['الإصدار: مدين 1245 غطاء نقدي (أو 1251 للمناقصات) بالغطاء + 5161 مصاريف خطابات الضمان (أو 6124 للمناقصات ومن غير مشروع) بالعمولة، دائن الخزنة أو البنك', 'التمديد: مدين 5161 أو 6124 بالعمولة، دائن البنك',
    'الاسترداد: مدين البنك، دائن 1245 أو 1251 بالغطاء', 'المصادرة: مدين 6512 غرامات وجزاءات (أو 5161)، دائن الغطاء + البنك بالجزء الإضافي', 'تسييل خطاب وارد لصالحنا: مدين البنك، دائن 4216 تعويضات (أو 4213 إيرادات متنوعة)'],
  keys: ['guarantees.cash_cover', 'guarantees.tender', 'cost.guarantee_fees', 'expense.bank_charges', 'expense.penalties', 'income.compensation', 'income.misc'],
  build: (d, ctx): Built | { skip: string } => {
    const cover = m(d.cover), fee = m(d.commission), extra = m(d.extra), kind = s(d.kind), text = `${KIND[kind] ?? kind} خطاب ضمان ${s(d.guaranteeCode)}${d.letterNo ? ` (${s(d.letterNo)})` : ''}`;
    const project = s(d.projectId), projectCc = project ? ctx.ccByProjectId(project) : null, ck = coverKey(d.tender), fk = feesKey(d.tender, project);
    if (project && !projectCc && (fk === 'cost.guarantee_fees' ? pos(fee) : false)) return { skip: 'المشروع مالوش مركز تكلفة — اعمل مزامنة المشاريع' };
    const fees = line(fk, 'debit', fee, `عمولة ${text}`, fk === 'cost.guarantee_fees' ? projectCc : ctx.adminCc);
    const out = (lines: TLine[]): Built => ({ date: s(d.date), description: text, lines });
    if (kind === 'issue' || kind === 'renew') return out([...line(ck, 'debit', cover, text), ...fees, ...cash(ctx, d.treasuryId, 'credit', cover.plus(fee), text)]);
    if (kind === 'release') return out([...cash(ctx, d.treasuryId, 'debit', cover, text), ...line(ck, 'credit', cover, text)]);
    if (kind === 'seize') return out([...line(s(d.accountKey), 'debit', cover.plus(extra), text, projectCc ?? ctx.adminCc), ...line(ck, 'credit', cover, text), ...cash(ctx, d.treasuryId, 'credit', extra, text)]);
    if (kind === 'liquidate') return out([...cash(ctx, d.treasuryId, 'debit', extra, text), ...line(s(d.accountKey), 'credit', extra, text, projectCc)]);
    return { skip: 'حركة غير معروفة' };
  },
};
export const ASSET_TEMPLATES: Template[] = [ASSET_ACQUISITION_TEMPLATE, ASSET_DEPRECIATION_TEMPLATE, ASSET_DISPOSAL_TEMPLATE, ASSET_PAYMENT_TEMPLATE, GUARANTEE_EVENT_TEMPLATE];
