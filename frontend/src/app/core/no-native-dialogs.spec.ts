// أسئلة البرنامج كلها من نافذة AskService: رسايل المتصفح (alert و confirm و prompt) ممنوعة في الشاشات
interface NdDirent { name: string; isDirectory(): boolean }
interface NdFs { readdirSync(dir: string, o: { withFileTypes: true }): NdDirent[]; readFileSync(path: string, enc: 'utf8'): string }
const proc = (globalThis as unknown as { process: { cwd(): string; getBuiltinModule(id: string): unknown } }).process;
const nodeFs = proc.getBuiltinModule('node:fs') as NdFs;
const ndFiles = (dir: string): string[] => nodeFs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? ndFiles(`${dir}/${d.name}`) : d.name.endsWith('.ts') && !d.name.endsWith('.spec.ts') ? [`${dir}/${d.name}`] : []));
/** نداء مباشر أو من window؛ this.confirm() و ask.confirm() و prompt() (signal من غير نص) مش رسايل متصفح */
const NATIVE = /(?:\b(?:window|globalThis)\.|(?<![\w.$]))(?:alert|confirm|prompt)\((?!\)|o: )/;

describe('native browser dialogs', () => {
  it('are not used anywhere in the app', () => {
    const bad = ndFiles(`${proc.cwd()}/src/app`).flatMap((f) => nodeFs.readFileSync(f, 'utf8').split('\n').flatMap((l, i) => (NATIVE.test(l) ? [`${f.split('/src/app/')[1]}:${i + 1}`] : [])));
    expect(bad).toEqual([]);
  });
  it('the check itself catches the native calls', () => {
    expect(["if (!confirm('x')) return;", "window.prompt('س')", "const r = prompt(what)", "alert('x')"].every((l) => NATIVE.test(l))).toBe(true);
    expect(["this.ask.confirm({ title: 'x' })", '(click)="confirm()"', '@if (prompt(); as p)'].some((l) => NATIVE.test(l))).toBe(false);
  });
});
