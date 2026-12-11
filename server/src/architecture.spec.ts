import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * حدود الطبقات (TARGET_ARCHITECTURE §4) للموديولات المبنية بالبنية الجديدة (المرحلة 4 وما بعدها):
 *  - Controller: مايستوردش Repository ولا TypeORM/DataSource ولا pg (مفيش SQL في الـ API).
 *  - Service: مايكتبش SQL ومايستوردش DataSource مباشرة (بيكلم الـ Repository بتاعه أو TransactionRunner).
 *  - Repository: مايستوردش Service ولا Controller.
 *  - موديول مايستوردش Repository موديول تاني (بيستخدم الـ Service المعلن بس).
 * أي موديول جديد بيتضاف للقائمة دي.
 */
const LAYERED_MODULES = ['kpis', 'projects', 'workers', 'people', 'leaves', 'dailies', 'dues', 'equipment', 'costs', 'field-items', 'gl', 'approvals', 'history', 'parties', 'finance-rules', 'stock', 'warehouses', 'client-contracts', 'client-quantities', 'client-certificates', 'client-collections', 'client-guarantees', 'client-accounts', 'client-crm', 'client-comparison', 'client-archive', 'accounts-reports', 'inventory', 'party-status'];
const SRC = path.join(__dirname);

describe('architecture: layer boundaries for layered modules', () => {
  for (const mod of LAYERED_MODULES) {
    const dir = path.join(SRC, mod);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
    const imports = (f: string) => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    const src = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

    it(`${mod}: has the four layers (controller, service, repository, module)`, () => {
      for (const kind of ['controller', 'service', 'repository', 'module']) expect(files.some((f) => f.endsWith(`.${kind}.ts`))).toBe(true);
    });
    it(`${mod}: controllers do not touch data access`, () => {
      for (const f of files.filter((x) => x.endsWith('.controller.ts'))) {
        expect(imports(f).filter((i) => /repository|typeorm|^pg$|\/database\//.test(i))).toEqual([]);
        expect(src(f)).not.toMatch(/\b(SELECT|INSERT|UPDATE|DELETE)\b/);
      }
    });
    it(`${mod}: services contain no SQL and no direct DataSource`, () => {
      for (const f of files.filter((x) => x.endsWith('.service.ts'))) {
        expect(imports(f).filter((i) => /^typeorm$|@nestjs\/typeorm|^pg$/.test(i))).toEqual([]);
        expect(src(f)).not.toMatch(/\b(SELECT|INSERT INTO|UPDATE \w+ SET|DELETE FROM)\b/);
      }
    });
    it(`${mod}: repositories do not depend on services/controllers`, () => {
      for (const f of files.filter((x) => x.endsWith('.repository.ts'))) expect(imports(f).filter((i) => /\.(service|controller)$/.test(i))).toEqual([]);
    });
    it(`${mod}: no imports of another module's repository`, () => {
      for (const f of files) expect(imports(f).filter((i) => /\.repository$/.test(i) && !i.startsWith('./'))).toEqual([]);
    });
  }
});

/** Track C: المستودع ويب فقط — مفيش واجهة قديمة ولا روابط ليها ولا تحويل مزدوج */
describe('architecture: web-only repository (legacy desktop decommissioned)', () => {
  const ROOT = path.resolve(__dirname, '../..');
  it('legacy desktop folders and files are gone', () => {
    for (const p of ['renderer', 'web', 'src', 'build', 'vendor', 'tests-merge', 'tests-desktop', 'main.js', 'preload.js', 'icon.ico']) expect(fs.existsSync(path.join(ROOT, p))).toBe(false);
    expect(fs.existsSync(path.join(SRC, 'legacy-ui.ts'))).toBe(false);
  });
  it('the root keeps the web-only layout', () => {
    for (const p of ['server', 'frontend', 'docker', 'docker-compose.yml', 'frontend/proxy.conf.json']) expect(fs.existsSync(path.join(ROOT, p))).toBe(true);
  });
  const frontendFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? frontendFiles(path.join(dir, e.name)) : /\.(ts|html)$/.test(e.name) ? [path.join(dir, e.name)] : []));
  it('the frontend has no link to /legacy/ and no legacy page target', () => {
    for (const f of frontendFiles(path.join(ROOT, 'frontend/src'))) {
      const s = fs.readFileSync(f, 'utf8');
      if (/architecture|\.spec\.ts$/.test(f)) continue;
      expect(`${f}: ${/['"`(]\/legacy[/#'"`]/.test(s)}`).toBe(`${f}: false`);
      expect(`${f}: ${/target:\s*'legacy'/.test(s)}`).toBe(`${f}: false`);
    }
  });
  it('every page route is an Angular route with a path', () => {
    const s = fs.readFileSync(path.join(ROOT, 'frontend/src/app/core/page-routes.ts'), 'utf8');
    const rows = s.split('\n').filter((l) => /^\s*\{ key: '/.test(l));
    expect(rows.length).toBeGreaterThan(40);
    for (const l of rows) expect(l).toMatch(/target: 'angular', path: '\//);
  });
  it('the dev env example matches the documented 3-command workflow', () => {
    const env = fs.readFileSync(path.join(ROOT, 'server/.env.example'), 'utf8');
    for (const k of ['DB_PORT=55432', 'DB_PASSWORD=devpass', 'COOKIE_SECURE=false', 'ADMIN_INITIAL_PASSWORD=Admin@12345']) expect(env).toContain(k);
    const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8');
    expect(compose).toMatch(/^\s{2}db:/m);
    expect(compose).toContain('55432:5432');
    const pk = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(Object.keys(pk.scripts)).toEqual(expect.arrayContaining(['backend', 'frontend']));
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend/proxy.conf.json'), 'utf8'))['/api'].target).toBe('http://localhost:3000');
  });
});
