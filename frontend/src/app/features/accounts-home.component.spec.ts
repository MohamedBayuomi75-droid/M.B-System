import { SCREENS } from './accounts-home.component';

describe('the cards of «المحاسبة والحسابات»', () => {
  it('«الذمم والمدفوعات» carries the three tabs of its page, and the two lists of parties', () => {
    const card = SCREENS.find((s) => s.id === 'parties')!;
    expect(card.links.map((l) => [l.label, l.path, l.tab ?? null])).toEqual([
      ['علينا', '/receivables', 'payable'], ['لنا', '/receivables', 'receivable'], ['سجل المدفوعات والمقبوضات', '/receivables', 'log'], ['حسابات العملاء', '/client-accounts', null], ['الموردون', '/suppliers', null],
    ]);
  });
});
