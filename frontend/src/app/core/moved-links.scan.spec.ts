// الروابط كلها بتفتح المكان الجديد على طول: التحويل في app.routes.ts للروابط المحفوظة برّه البرنامج بس
interface MlDirent { name: string; isDirectory(): boolean }
interface MlFs { readdirSync(dir: string, o: { withFileTypes: true }): MlDirent[]; readFileSync(path: string, enc: 'utf8'): string }
const mlProc = (globalThis as unknown as { process: { cwd(): string; getBuiltinModule(id: string): unknown } }).process;
const mlFs = mlProc.getBuiltinModule('node:fs') as MlFs;
const mlFiles = (dir: string): string[] => mlFs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? mlFiles(`${dir}/${d.name}`) : d.name.endsWith('.ts') && !d.name.endsWith('.spec.ts') ? [`${dir}/${d.name}`] : []));
/** عنوان شاشة اتشالت؛ عناوين السيرفر (/api/v1/…) بنفس الاسم لسه شغّالة */
const GONE = /(?<!\/api\/v1)\/(?:worker-dues|supplier-payments|client-collections)\b/;

describe('links to the three removed pages', () => {
  it('are not left in any screen', () => {
    const bad = mlFiles(`${mlProc.cwd()}/src/app`).flatMap((f) => mlFs.readFileSync(f, 'utf8').split('\n').flatMap((l, i) => (GONE.test(l) ? [`${f.split('/src/app/')[1]}:${i + 1}`] : [])));
    expect(bad).toEqual([]);
  });
  it('the check itself tells a screen from a server address', () => {
    expect(["routerLink=\"/worker-dues\"", "'/app/supplier-payments?supplierId='", "import('./features/client-collections.page')"].every((l) => GONE.test(l))).toBe(true);
    expect(["'/api/v1/supplier-payments/options'", '`/api/v1/client-collections/${id}`'].some((l) => GONE.test(l))).toBe(false);
  });
});
