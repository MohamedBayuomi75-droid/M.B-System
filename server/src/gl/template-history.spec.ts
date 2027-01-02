import { POSTING_TEMPLATES } from './posting-templates';
import { TEMPLATE_HISTORY } from './template-history';

describe('posting templates change log', () => {
  it('covers every template, and ends at its current version (a new version needs its own line)', () => {
    expect(Object.keys(TEMPLATE_HISTORY).sort()).toEqual(POSTING_TEMPLATES.map((t) => t.docType).sort());
    expect(Object.fromEntries(Object.entries(TEMPLATE_HISTORY).map(([k, v]) => [k, v.at(-1)?.version]))).toEqual(Object.fromEntries(POSTING_TEMPLATES.map((t) => [t.docType, t.version])));
  });
  it('is in order, with real dates and a description for every change', () => {
    for (const [docType, log] of Object.entries(TEMPLATE_HISTORY)) {
      log.forEach((x, i) => {
        expect([docType, new Date(x.date).toISOString().slice(0, 10), x.change.length > 5]).toEqual([docType, x.date, true]);
        if (i) expect([docType, x.version > log[i - 1].version, x.date >= log[i - 1].date]).toEqual([docType, true, true]);
      });
    }
  });
});
