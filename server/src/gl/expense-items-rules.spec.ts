import * as fs from 'node:fs';
import * as path from 'node:path';
import { COA_TEMPLATE } from './coa-template';
import { guideOf, itemDefaults, lockedMessage, manualEntryOf } from './expense-items-rules';
import { POSTING_TEMPLATES } from './posting-templates';

/** حسابات القوالب بترحّل عليها، ومع كده مفتوحة في المصروفات من غير تنبيه: الترحيل عليها عمره ما بيكون نفس المستند اللي بيتكتب هنا */
const OPEN = ['cost.site_misc', 'expense.bank_charges', 'expense.penalties'];
const isItem = (k: string) => /^(cost|expense)\./.test(k);
const posted = [...new Set(POSTING_TEMPLATES.flatMap((t) => [...t.keys]))].filter(isItem).sort();

describe('where each expense item is recorded', () => {
  it('every cost or expense account a document posts to is either guided to its screen or knowingly open', () => {
    expect(posted.length).toBeGreaterThan(12);
    expect(posted.filter((k) => !guideOf(k) && !OPEN.includes(k))).toEqual([]);
    expect(OPEN.filter((k) => guideOf(k) || !posted.includes(k))).toEqual([]); // القايمة مافيهاش سطر قديم
  });

  it('an item is closed only when a document really posts it, so nothing is left with no way to record it', () => {
    const closed = COA_TEMPLATE.filter((a) => guideOf(a.key)?.locked);
    // 5122 مفيش قالب بيرحّل عليه بنفسه: يوميات المشرف والسواق بتنزل مع الأجور من نفس الشاشة
    expect(closed.filter((a) => !posted.includes(a.key!)).map((a) => a.code)).toEqual(['5122']);
    expect(closed.map((a) => a.code).sort()).toEqual(['5111', '5121', '5122', '5131', '5136', '5141', '5156', '5171', '6111', '6311', '6511']);
  });

  it('calls every screen by the name on its own page', () => {
    const pages = fs.readFileSync(path.join(__dirname, '../../../frontend/src/app/core/page-routes.ts'), 'utf8').split('\n');
    const screens = COA_TEMPLATE.map((a) => guideOf(a.key)).filter((g) => g?.path && g.path !== '/warehouses/supply'); // التوريدات شاشة جوه المخازن من غير سطر
    expect(screens.length).toBeGreaterThan(12);
    for (const g of screens) expect([g!.screen, pages.some((l) => l.includes(`label: '${g!.screen}'`) && l.includes(`path: '${g!.path}'`))]).toEqual([g!.screen, true]);
  });

  it('names the item and the screen, and says why', () => {
    const m = lockedMessage('أجور العمال (اليوميات)', guideOf('cost.labor')!);
    expect(m).toContain('«أجور العمال (اليوميات)»');
    expect(m).toContain('«مستحقات الأفراد والمعدات»');
    expect(m).toContain('مرتين');
  });

  it('the rule decides for the accounts it knows, and the accountant decides for the rest', () => {
    const open = (system_key: string | null, manual_entry: boolean | null) => manualEntryOf({ system_key, manual_entry });
    expect([open('cost.labor', true), open('cost.labor', null)]).toEqual([false, false]);
    expect([open('cost.fuel', false), open('cost.maintenance', false), open('expense.social_insurance', false), open('expense.discount_allowed', false)]).toEqual([true, true, true, true]); // «مقفول» اتحفظ من المزامنة القديمة
    expect([open('cost.transport', false), open(null, false), open(null, null), open('cost.transport', true)]).toEqual([false, false, true, true]);
    expect([itemDefaults({ code: '5121', system_key: 'cost.labor' }).manualEntry, itemDefaults({ code: '5132', system_key: 'cost.fuel' }).manualEntry]).toEqual([false, true]);
  });
});
