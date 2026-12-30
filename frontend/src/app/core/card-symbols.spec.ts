import { SYMBOLS, symbolsFor } from './card-symbols';

interface Dirent { name: string; isDirectory(): boolean }
interface Fs { readdirSync(dir: string, o: { withFileTypes: true }): Dirent[]; readFileSync(path: string, enc: 'utf8'): string }
const node = (globalThis as unknown as { process: { cwd(): string; getBuiltinModule(id: string): unknown } }).process;
const fs = node.getBuiltinModule('node:fs') as Fs;
const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /(?<!\.spec)\.ts$/.test(e.name) ? [`${dir}/${e.name}`] : []));
/** صفوف الكروت المكتوبة في الصفحات: كل صف بأسامي كروته الثابتة */
const rows = sources(node.cwd().replace(/\\/g, '/') + '/src/app/features').filter((p) => !p.includes('dashboard')).flatMap((p) => {
  const text = fs.readFileSync(p, 'utf8');
  return text.split(/class="(?:stats-row|sc-row|oi-grid)/).slice(1).map((part) => ({
    at: p.split('/').pop()!, labels: [...part.matchAll(/class="(?:lbl|sc-lbl)"[^>]*>([^<]*)/g)].map((m) => m[1].replace(/\{\{.*?\}\}/g, '').trim()).filter((x) => /[\u0600-\u06FF]{3}/.test(x)),
  }));
}).filter((x) => x.labels.length);

describe('card symbols', () => {
  it('draws every symbol differently', () => { const v = Object.values(SYMBOLS); expect(new Set(v).size).toBe(v.length); });
  it('gives equipment kinds, ages and people their own symbols', () => {
    const k = (l: string[], p = '') => symbolsFor(l, p).map((s) => s.key);
    expect(k(['الكل', 'المعدات', 'السيارات الملاكي', 'سيارات النقل', 'سيارات خارجية'], '/app/equipment')).toEqual(['keys', 'tractor', 'sedan', 'lorry', 'gate']);
    expect(k(['الإجمالي', '0-30 يوم', '31-60 يوم', '61-90 يوم', 'أكتر من 90', 'متأخر'])).toEqual(['sum', 'd30', 'd60', 'd90', 'over', 'alarm']);
    expect(k(['الكل', 'بدون قسم أو وظيفة', 'المستقيلين', 'المعاشات', 'الموظفين'], '/app/employees')).toEqual(['team', 'unsorted', 'exit', 'chair', 'tie']);
  });
  it('knows the cost families of the chart of accounts, code first', () => {
    const keys = symbolsFor(['511 — المواد', '512 — العمالة', '513 — المعدات', '514 — مقاولي الباطن', '515 — مصروفات مواقع أخرى', '516 — تكاليف العقد']).map((s) => s.key);
    expect(keys.filter((k) => k.startsWith('letters:'))).toEqual([]); expect(new Set(keys).size).toBe(6);
  });
  it('does not read a word inside another word', () => { expect(symbolsFor(['عدد الفواتير (بعد الفلترة)', 'قسم النجارين', 'الوقود (لتر)']).map((s) => s.key.split(':')[0])).toEqual(['invoice', 'letters', 'fuel']); });
  it('never repeats a symbol in one row', () => {
    const s = symbolsFor(['إجمالي', 'إجمالي', 'إجمالي أول', 'الحدادين', 'النجارين']); expect(new Set(s.map((x) => x.key)).size).toBeGreaterThanOrEqual(4);
    expect(rows.filter(({ labels }) => { const u = [...new Set(labels)]; return new Set(symbolsFor(u).map((x) => x.key)).size !== u.length; })).toEqual([]);
  });
  it('knows every card name written in the pages', () => {
    expect(rows.length).toBeGreaterThan(40);
    expect(rows.flatMap(({ at, labels }) => symbolsFor([...new Set(labels)]).filter((s) => s.key.startsWith('letters:')).map((s) => `${at} ${s.key}`))).toEqual([]);
  });
  it('escapes user-written names', () => { expect(symbolsFor(['<b>&'])[0].svg).not.toMatch(/<b>|&(?!#)/); });
  it('has a different drawing for every tab of the pages that had old tabs', () => {
    const rows = [['علينا', 'مستحقات الشهر', 'لنا', 'سجل المدفوعات والمقبوضات'], ['قائمة الدخل', 'الميزانية', 'التدفقات النقدية', 'المركز المالي'], ['استلام', 'استلام من فاتورة', 'مرتجع لمورد', 'تحويل خامات', 'تحويل بين المخازن', 'صرف', 'التقييم', 'الجرد'],
      ['كل الحالات', 'مسددة', 'مسددة جزئياً', 'غير مسددة', 'متأخرة', 'مرتجعات'], ['الربع الأول', 'الربع الثاني', 'الربع الثالث', 'الربع الرابع', 'السنة كاملة'], ['الشركة', 'أوراق العمل', 'تعديلات مخصصة', 'باقي الإعدادات'], ['البيانات', 'العقود', 'المستخلصات', 'الدفعات', 'كشف الحساب']];
    for (const row of rows) { const keys = symbolsFor(row).map((x) => x.key); expect(keys.filter((x) => x.startsWith('letters:'))).toEqual([]); expect(new Set(keys).size).toBe(row.length); }
  });
});
