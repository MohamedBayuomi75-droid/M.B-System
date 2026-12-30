import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';
import { COA_TEMPLATE } from '../src/gl/coa-template';

/**
 * خصائص بنود المصروفات على شجرة الحسابات (المرحلة أ): كل حساب تحليلي تحت 51 و52 و54 له خصائص (نوع التكلفة، مشروع/مرفق/تقسيم، حد أقصى).
 * الحسابات اللي شاشة تانية بترحّل عليها (مستحقات، مخزن، إهلاك…) مقفولة للإدخال اليدوي عشان مايحصلش عدّ مزدوج.
 */
describe('gl expense items (account properties)', () => {
  let t: TestApp;
  let admin: string;
  let accountant: string;
  let viewer: string;
  let outsider: string;
  let k = 0;
  const G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `ei-key-${++k}`).send(body);
  const patch = (path: string, body: Record<string, unknown>, tok = admin) => t.http().patch(path).set(bearer(tok)).send(body);
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  const eligible = COA_TEMPLATE.filter((r) => r.code.length === 4 && /^(5|61|62|64|65)/.test(r.code));

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    accountant = (await newUser(t, admin, 'ei_acc', 'glAccountant')).token;
    viewer = (await newUser(t, admin, 'ei_view', 'viewer')).token;
    outsider = (await newUser(t, admin, 'ei_wh', 'warehouse')).token;
    expect((await post(`${G}/accounts/load-template`)).status).toBe(201);
  });
  afterAll(async () => t?.close());

  it('403 before anything else', async () => {
    expect((await get(`${G}/expense-items`, outsider)).status).toBe(403);
    expect((await get(`${G}/expense-items`, viewer)).status).toBe(200);
    expect((await post(`${G}/expense-items/sync`, {}, viewer)).status).toBe(403);
    expect((await patch(`${G}/expense-items/nope`, { rev: 1 }, viewer)).status).toBe(403);
  });

  it('lists eligible leaf accounts with defaults before any sync, then sync creates the rows once', async () => {
    const before = (await get(`${G}/expense-items`, accountant)).body;
    expect(before.rows.length).toBe(eligible.length);
    expect(before.rows.every((r: { configured: boolean }) => !r.configured)).toBe(true);
    // الإهلاك (63) مش بيتدخّل يدوي
    expect(before.rows.some((r: { code: string }) => r.code.startsWith('63'))).toBe(false);
    const s1 = await post(`${G}/expense-items/sync`, {}, accountant);
    expect([s1.status, s1.body.created]).toEqual([201, eligible.length]);
    const s2 = await post(`${G}/expense-items/sync`, {}, accountant);
    expect(s2.body.created).toBe(0);
  });

  it('defaults by branch: cost type, project required, manual entry blocked where another screen posts the item', async () => {
    const rows = (await get(`${G}/expense-items`)).body.rows as { code: string; costType: string; requiresProject: boolean; splittable: boolean; manualEntry: boolean; configured: boolean; path: string }[];
    const by = (c: string) => rows.find((r) => r.code === c)!;
    expect([by('5151').costType, by('5151').requiresProject, by('5151').splittable, by('5151').manualEntry]).toEqual(['site', true, true, true]);
    expect([by('6121').costType, by('6121').requiresProject, by('6121').manualEntry]).toEqual(['admin', false, true]);
    expect([by('6411').costType, by('6411').manualEntry]).toEqual(['finance', true]);
    for (const c of ['5121', '5122', '5131', '5136', '5111', '5141', '5156', '5171', '6111', '6511']) expect([c, by(c).manualEntry]).toEqual([c, false]);
    for (const c of ['5112', '5132', '5133', '5154', '5155', '6112', '6412']) expect([c, by(c).manualEntry]).toEqual([c, true]);
    expect(by('5151').configured).toBe(true);
    expect(by('5151').path).toBe('تكاليف المشروعات والتشغيل › تكاليف المشروعات المباشرة › مصروفات مواقع أخرى › نقل ومشال');
  });

  it('edit properties with rev, validate, 409 on stale rev, 404 for non-expense account', async () => {
    const row = () => get(`${G}/expense-items`).then((r) => r.body.rows.find((x: { code: string }) => x.code === '5153'));
    const r0 = await row();
    const ok = await patch(`${G}/expense-items/${r0.accountId}`, { rev: r0.rev, requiresAttachment: true, maxAmount: '5000.5', splittable: false }, accountant);
    expect([ok.status, ok.body.requiresAttachment, ok.body.maxAmount, ok.body.splittable]).toEqual([200, true, '5000.500000', false]);
    expect((await patch(`${G}/expense-items/${r0.accountId}`, { rev: r0.rev, splittable: true }, accountant)).status).toBe(409);
    const r1 = await row();
    expect((await patch(`${G}/expense-items/${r1.accountId}`, { rev: r1.rev, maxAmount: '-3' }, accountant)).status).toBe(400);
    expect((await patch(`${G}/expense-items/${r1.accountId}`, { rev: r1.rev, costType: 'bogus' }, accountant)).status).toBe(400);
    const clear = await patch(`${G}/expense-items/${r1.accountId}`, { rev: r1.rev, maxAmount: null }, accountant);
    expect([clear.status, clear.body.maxAmount]).toEqual([200, null]);
    const cash = (await get(`${G}/accounts`)).body.rows.find((a: { code: string }) => a.code === '1211');
    expect((await patch(`${G}/expense-items/${cash.id}`, { rev: 1, splittable: true }, accountant)).status).toBe(404);
  });

  it('a deactivated account drops out of the list; chart changes are never needed for properties', async () => {
    const acc = (await get(`${G}/accounts`)).body.rows.find((a: { code: string }) => a.code === '6129');
    expect((await patch(`${G}/accounts/${acc.id}`, { rev: acc.rev, active: false }, accountant)).status).toBe(200);
    const rows = (await get(`${G}/expense-items`)).body.rows as { code: string }[];
    expect(rows.some((r) => r.code === '6129')).toBe(false);
  });
});
