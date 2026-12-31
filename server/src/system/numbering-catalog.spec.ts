import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NUMBER_SERIES, seriesOf } from './numbering-catalog';

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : []; });

describe('numbering catalogue', () => {
  it('maps a counter to its series and year', () => {
    const at = (s: string) => { const r = seriesOf(s); return r && [NUMBER_SERIES[r.index].label, r.year]; };
    expect(at('gl.journal.2027')).toEqual(['القيود اليومية', '2027']);
    expect(at('archive:co:2027')).toEqual(['أرشيف الشركة', '2027']);
    expect(at('subcontractor')).toEqual(['مقاولي الباطن', null]);
    expect(at('subcontractor-contract:2027')).toEqual(['عقود المقاولين', '2027']);
    expect([at('client-contract:20'), at('something-else:2027')]).toEqual([null, null]);
  });
  it('stock counts and subcontractor contracts have different prefixes', () => {
    const ex = (scope: string) => NUMBER_SERIES[seriesOf(scope)!.index].example;
    expect([ex('stock-count:2027').slice(0, 4), ex('subcontractor-contract:2027').slice(0, 3)]).toEqual(['STK-', 'SC-']);
  });
  it('every place that issues a number is in the catalogue', () => {
    const calls = files(join(__dirname, '..')).flatMap((f) => readFileSync(f, 'utf8').match(/numbering\.issue\(/g) ?? []).length;
    // مكان جديد بيصرف رقم ← ضيف سلسلته في numbering-catalog.ts وزوّد العدد
    expect(calls).toBe(35);
    expect(new Set(NUMBER_SERIES.map((s) => s.scope).filter(Boolean)).size).toBe(NUMBER_SERIES.filter((s) => s.scope).length);
  });
});
