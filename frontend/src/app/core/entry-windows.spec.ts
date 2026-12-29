// قاعدة نوافذ الإدخال: بتتقفل من علامة × بس. الضغط برة مابيقفلهاش (عشان اللي اتكتب مايضيعش)، ومفيش زر «إلغاء» في آخرها.
interface Dirent { name: string; isDirectory(): boolean }
interface Fs { readdirSync(dir: string, o: { withFileTypes: true }): Dirent[]; readFileSync(path: string, enc: 'utf8'): string }
const node = (globalThis as unknown as { process: { cwd(): string; getBuiltinModule(id: string): unknown } }).process;
const fs = node.getBuiltinModule('node:fs') as Fs;

/** «معاينة ملف» نافذة عرض، مفيهاش حاجة تضيع */
const VIEWERS = ['attPreview'];
/** سؤال قبل إيقاف أو حذف: الخانة الوحيدة فيه سبب، و«إلغاء» هو إجابة «لأ» */
const CONFIRMS = ['whRemove', 'party-deact-modal'];
const FIELDS = /<(input|select|textarea|app-record-files|app-attachments|app-inventory|app-job-select|mb-job-select)\b|\[\(ngModel\)\]/;
/** زر كل شغلته يقفل النافذة (مش «إلغاء المستند») */
const CLOSER = /<button[^>]*\(click\)="(?:close\(\)|closed\.emit\(\)|\w+ = null|\w+\.set\((?:null|false|'')\))"[^>]*>\s*إلغاء\s*<\/button>/;

interface Win { at: string; tag: string; html: string }
function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /(?<!\.spec)\.ts$/.test(e.name) ? [`${dir}/${e.name}`] : []));
}
function windowsIn(path: string): Win[] {
  const text = fs.readFileSync(path, 'utf8');
  return [...text.matchAll(/<div\b[^>]*class="[^"]*\bmodal-(?:overlay|backdrop)\b[^"]*"[^>]*>/g)].map((m) => {
    const divs = /<(\/?)div\b[^>]*>/g; divs.lastIndex = m.index;
    let depth = 0, end = text.length;
    for (let d = divs.exec(text); d; d = divs.exec(text)) { depth += d[1] ? -1 : 1; if (!depth) { end = divs.lastIndex; break; } }
    return { at: `${path.split('/').pop()}:${text.slice(0, m.index).split('\n').length}`, tag: m[0], html: text.slice(m.index, end) };
  });
}

describe('entry windows', () => {
  const entry = sources(node.cwd().replace(/\\/g, '/') + '/src/app').flatMap(windowsIn).filter((w) => FIELDS.test(w.html) && !VIEWERS.some((v) => w.tag.includes(v)));
  const forms = entry.filter((w) => !CONFIRMS.some((c) => w.html.includes(c)));
  const where = (list: Win[]) => list.map((w) => w.at);

  it('finds the windows', () => expect(entry.length).toBeGreaterThan(50));
  it('stay open when the user clicks outside them', () => expect(where(entry.filter((w) => /\((?:click|mousedown|pointerdown)\)="(?!\$event\.stopPropagation\(\)")/.test(w.tag)))).toEqual([]));
  it('have no cancel button', () => expect(where(forms.filter((w) => CLOSER.test(w.html.slice(w.html.lastIndexOf('modal-footer')))))).toEqual([]));
  it('can always be closed from the × in the header', () => expect(where(forms.filter((w) => !w.html.includes('modal-close')))).toEqual([]));
});
