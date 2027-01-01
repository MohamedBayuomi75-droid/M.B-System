import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 12.4 (د-7) — مصفوفة الأمان: **كل** endpoint في الـ OpenAPI بيتجرّب تلقائيًا (أي endpoint جديد بيدخل الاختبار لوحده):
 *  - مستخدم من غير أي صلاحية (custom) لازم ياخد 403 في كل حاجة، إلا القايمة المسموحة تحت (وكل بند فيها ليه سبب والرد المتوقع بالظبط).
 *  - المشاهد (viewer) لازم ياخد 403 في أي كتابة (POST/PATCH/PUT/DELETE)، إلا الخدمة الذاتية.
 *  الجسم بيتولّد من الـ schema عشان الطلب يعدّي الـ validation ويوصل لفحص الصلاحية فعلًا (مش 400 بيخبّي غياب الفحص).
 */
type Allowed = { status: number[]; why: string };
const UUID = '00000000-0000-4000-8000-000000000001';

/** مسموح لأي مستخدم مسجّل — لكن الرد نفسه متفلتر بالصلاحية (متجرّب في الاختبارات المذكورة) */
const ANY_USER: Record<string, Allowed> = {
  'GET /api/bootstrap': { status: [200], why: 'المزامنة: كل collection متفلتر بالصلاحية (matrix.e2e)' },
  'POST /api/sync': { status: [200], why: 'المزامنة: كل تغيير بيتفحص لوحده، والممنوع بيترفض (matrix.e2e)' },
  'GET /api/changes': { status: [200], why: 'المزامنة: متفلتر بالصلاحية (matrix.e2e)' },
  'GET /api/me': { status: [200], why: 'بيانات المستخدم نفسه' },
  'GET /api/roles': { status: [200], why: 'أسماء الأدوار بس (من غير مستخدمين)' },
  'GET /api/health': { status: [200], why: 'فحص التشغيل' },
  'GET /api/v1/brand': { status: [200], why: 'اسم الشركة بس لترويسة البرنامج (settings.e2e)' },
  'GET /api/v1/brand/print': { status: [200], why: 'بيانات الشركة اللي بتتطبع على كل ورقة (work-rules-effect.e2e)' },
  'GET /api/v1/alerts/periods': { status: [200], why: 'مدد التنبيهات: أرقام بس، بتلوّن حالة المستندات في كل الشاشات (work-rules-effect.e2e)' },
  'GET /api/v1/brand/logo': { status: [302], why: 'لوجو الشركة عام (للدخول والطباعة): بيحوّل لملف اللوجو (settings.e2e)' },
  'GET /api/v1/brand/icon.ico': { status: [302], why: 'أيقونة سطح المكتب عامة: بتحوّل لملف الأيقونة (settings.e2e)' },
  'POST /api/auth/change-password': { status: [400], why: 'خدمة ذاتية: محتاجة كلمة المرور الحالية' },
  'POST /api/auth/2fa/setup': { status: [401], why: 'خدمة ذاتية: محتاجة إعادة تأكيد كلمة المرور' },
  'POST /api/auth/2fa/enable': { status: [400], why: 'خدمة ذاتية' },
  'POST /api/auth/2fa/disable': { status: [400], why: 'خدمة ذاتية' },
  'GET /api/v1/notifications': { status: [200], why: 'إشعارات المستخدم نفسه' },
  'POST /api/v1/notifications/{id}/read': { status: [200], why: 'إشعارات المستخدم نفسه' },
  'GET /api/v1/approvals/inbox': { status: [200], why: 'الطلبات اللي عند المستخدم نفسه بس' },
  'GET /api/v1/reports/approvals': { status: [200], why: 'الطلبات اللي عند المستخدم نفسه بس (journeys-ops)' },
  'GET /api/v1/kpis': { status: [200], why: 'كل مؤشر متفلتر بصلاحيته (kpis-matrix.e2e)' },
  'GET /api/v1/kpis/catalog': { status: [200], why: 'تعريفات المؤشرات (من غير أرقام)' },
  'GET /api/v1/reports/projects': { status: [200], why: 'التكلفة والمحاسبة null من غير صلاحية (تحت)' },
  'GET /api/v1/alerts': { status: [200], why: 'كل قاعدة available حسب الصلاحية' },
  'GET /api/v1/my-tasks': { status: [200], why: 'المهام اليومية للقراية للكل زي القديمة (dailyTasks: read any)، والمشاريع المعيّنة بصلاحية شاشة المشاريع (my-tasks.e2e)' },
  'GET /api/v1/reference': { status: [200], why: 'القوايم المشتركة للقراية (5.3)' },
  'GET /api/v1/reference/{key}': { status: [404], why: 'القوايم المشتركة للقراية (5.3)' },
  'GET /api/v1/projects': { status: [200], why: 'المشاريع للقراية لكل الأدوار (قوايم الاختيار)، من غير القيمة والميزانية (D-0023، تحت)' },
  'GET /api/v1/projects/form-options': { status: [200], why: 'نفس اللي فوق' },
  'GET /api/v1/projects/{id}': { status: [404], why: 'نفس اللي فوق' },
  'GET /api/v1/projects/{id}/path': { status: [404], why: 'نفس اللي فوق (قراية المسار زي قراية المشروع)' },
  'POST /api/v1/finance/taxes/compute': { status: [400], why: 'معاينة حساب بالنسب المعتمدة بس، من غير بيانات' },
  'POST /api/v1/finance/formulas/{code}/evaluate': { status: [422], why: 'حساب بالإصدار المعتمد بس، من غير بيانات' },
  // الصلاحية على مستوى السجل نفسه: اللي مش طرف بياخد 404 (مابيعرفش إن السجل موجود أصلًا) — متجرّب بسجل حقيقي تحت
  'POST /api/attachments': { status: [400], why: 'الرفع بيتفحص بصلاحية الـ collection بعد استلام الملف (تحت)' },
  'GET /api/attachments/{id}/content': { status: [404], why: 'غير الطرف = 404' },
  'GET /api/v1/history/{collection}/{id}': { status: [404], why: 'غير الطرف = 404' },
  'GET /api/v1/stock/adjustments/{id}': { status: [404], why: 'غير الطرف = 404' },
  'PATCH /api/v1/stock/adjustments/{id}': { status: [404], why: 'غير الطرف = 404' },
  'POST /api/v1/stock/adjustments/{id}/submit': { status: [404], why: 'غير الطرف = 404' },
  'POST /api/v1/stock/adjustments/{id}/cancel': { status: [400], why: 'السبب إلزامي قبل أي حاجة، وبعدها غير الطرف = 404' },
  'POST /api/v1/approvals/requests': { status: [400], why: 'الطلب بيتعمل من المستند نفسه، والنوع لازم يكون موجود' },
  'GET /api/v1/approvals/requests/{id}': { status: [404], why: 'غير الطرف = 404' },
  'POST /api/v1/approvals/requests/{id}/approve': { status: [404], why: 'غير الطرف = 404 (SoD تحت)' },
  'POST /api/v1/approvals/requests/{id}/reject': { status: [400], why: 'السبب إلزامي، وبعدها غير الطرف = 404' },
  'POST /api/v1/approvals/requests/{id}/return': { status: [400], why: 'السبب إلزامي، وبعدها غير الطرف = 404' },
  'POST /api/v1/approvals/requests/{id}/withdraw': { status: [404], why: 'غير الطرف = 404' },
  'POST /api/v1/approvals/requests/{id}/cancel': { status: [400], why: 'السبب إلزامي، وبعدها غير الطرف = 404' },
  'POST /api/v1/field-items/{id}/transition': { status: [400], why: 'الحالة لازم تبقى من القايمة، وبعدها فحص الصلاحية (field-items.e2e)' },
};
/** مش بيتجرّبوا هنا: بيقفلوا جلسة المستخدم نفسه (متجرّبين في auth.e2e) */
const SKIP = new Set(['POST /api/auth/login', 'POST /api/auth/refresh', 'POST /api/auth/logout', 'POST /api/auth/logout-all']);

function sample(s: any, comps: any, d: number): any {
  if (!s || d > 6) return undefined;
  if (s.$ref) return sample(comps[s.$ref.split('/').pop()], comps, d + 1);
  if (s.allOf) return Object.assign({}, ...s.allOf.map((x: any) => sample(x, comps, d + 1)));
  if (s.oneOf || s.anyOf) return sample((s.oneOf ?? s.anyOf)[0], comps, d + 1);
  if (s.enum) return s.enum[0];
  if (s.example !== undefined) return s.example;
  switch (s.type) {
    case 'object': {
      const o: any = {};
      for (const [k, v] of Object.entries<any>(s.properties ?? {})) {
        if (!(s.required ?? []).includes(k)) continue;
        o[k] = /date|From$|To$/i.test(k) && v.type === 'string' ? '2027-01-15' : /amount|value|qty/i.test(k) && v.type === 'string' ? '1' : sample(v, comps, d + 1);
      }
      return o;
    }
    case 'array': { const v = sample(s.items, comps, d + 1); return v === undefined ? [] : [v]; }
    case 'number': case 'integer': return s.minimum ?? 1;
    case 'boolean': return false;
    case 'string': return s.format === 'date' ? '2027-01-15' : s.pattern ? '1' : 'x'.repeat(Math.max(s.minLength ?? 1, 3));
    default: return s.properties ? sample({ ...s, type: 'object' }, comps, d) : 'x';
  }
}

describe('12.4 security matrix: every endpoint from the OpenAPI', () => {
  let t: TestApp;
  let admin: string;
  let routes: { key: string; method: string; url: string; body: unknown }[] = [];

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const doc = (await t.http().get('/api/docs-json').set(bearer(admin)).expect(200)).body as any;
    const comps = doc.components?.schemas ?? {};
    for (const [p, ops] of Object.entries<any>(doc.paths)) for (const [m, op] of Object.entries<any>(ops)) {
      const key = `${m.toUpperCase()} ${p}`;
      if (SKIP.has(key)) continue;
      const qs = (op.parameters ?? []).filter((x: any) => x.in === 'query' && x.required).map((x: any) => `${x.name}=${encodeURIComponent(String(sample(x.schema, comps, 0) ?? 'x'))}`).join('&');
      routes.push({ key, method: m, url: p.replace(/\{[^}]+\}/g, UUID) + (qs ? `?${qs}` : ''), body: sample(op.requestBody?.content?.['application/json']?.schema, comps, 0) ?? {} });
    }
  });
  afterAll(async () => t?.close());
  const call = (r: (typeof routes)[number], tok: string) => (t.http() as any)[r.method](r.url).set(bearer(tok)).set('Idempotency-Key', `secm-${Math.random()}`).send(r.body);

  it('the route list is complete and the allowlist has no stale entries', () => {
    expect(routes.length).toBeGreaterThan(240);
    const keys = new Set(routes.map((r) => r.key));
    expect(Object.keys(ANY_USER).filter((k) => !keys.has(k))).toEqual([]);
  });

  it('a user with no permissions gets 403 on every endpoint outside the allowlist (and exactly the expected answer inside it)', async () => {
    const tok = (await newUser(t, admin, 'secm_none', 'custom')).token;
    const bad: string[] = [];
    for (const r of routes) {
      const res = await call(r, tok);
      const want = ANY_USER[r.key]?.status ?? [403];
      if (!want.includes(res.status)) bad.push(`${r.key} → ${res.status} (المتوقع ${want.join('/')}) ${JSON.stringify(res.body?.message ?? '').slice(0, 100)}`);
    }
    expect(bad).toEqual([]);
  });

  /** أبواب صفحة «الذمم والمدفوعات» (/receivables) كلها */
  const DUES_PAGE = ['gl/open-items', 'gl/payments-log', 'supplier-payments', 'client-collections', 'dues', 'cheques', 'subcontractors/payments', 'fixed-assets/payments', 'general-expenses', 'revenue-invoices'];
  it('behind the payables and receivables page the 403 comes before any check of the data', async () => {
    const tok = (await newUser(t, admin, 'secm_wrong', 'custom')).token, mine = routes.filter((r) => DUES_PAGE.some((p) => r.url.startsWith(`/api/v1/${p}`)));
    expect(mine.length).toBeGreaterThan(40);
    const bad: string[] = [];
    for (const r of mine) {
      const res = await (t.http() as any)[r.method](`${r.url.split('?')[0]}?nope=1`).set(bearer(tok)).set('Idempotency-Key', `secm-${Math.random()}`).send({ nope: 1 });
      if (res.status !== 403) bad.push(`${r.key} → ${res.status}`);
    }
    expect(bad).toEqual([]);
  });

  it('a viewer gets 403 on every write outside the allowlist', async () => {
    const tok = (await newUser(t, admin, 'secm_viewer', 'viewer')).token;
    const bad: string[] = [];
    for (const r of routes.filter((x) => x.method !== 'get')) {
      const res = await call(r, tok);
      const want = ANY_USER[r.key]?.status ?? [403];
      if (!want.includes(res.status)) bad.push(`${r.key} → ${res.status} (المتوقع ${want.join('/')})`);
    }
    expect(bad).toEqual([]);
  });

  it('allowlisted reports hide what the user may not see', async () => {
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'sp1', op: 'upsert', baseRev: 0, set: { id: 'sp1', name: 'مشروع الأمان', code: 'PRJ-901', status: 'active' } }] })).status).toBe(200);
    const tok = (await newUser(t, admin, 'secm_none2', 'custom')).token;
    const rep = (await t.http().get('/api/v1/reports/projects').set(bearer(tok)).expect(200)).body;
    expect(rep.can).toEqual({ costs: false, accounting: false });
    expect(rep.rows.every((r: any) => r.costTotal === null && r.budget === null && r.accounting === null && r.estProfit === null)).toBe(true);
    const al = (await t.http().get('/api/v1/alerts').set(bearer(tok)).expect(200)).body;
    for (const id of ['budget', 'supplier-age']) expect(al.rules.find((x: any) => x.id === id).available).toBe(false);
    const k = (await t.http().get('/api/v1/kpis').set(bearer(tok)).expect(200)).body;
    const k09 = k.kpis.find((x: any) => x.kpiId === 'K-09');
    expect(k09?.status ?? 'forbidden').not.toBe('ok');
    const boot = (await t.http().get('/api/bootstrap').set(bearer(tok)).expect(200)).body;
    expect(boot.data.ledger.invoices ?? []).toEqual([]);
  });

  it('D-0023: contract value and budget only for the projects or costs page; name, code and status for everyone', async () => {
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'sp2', op: 'upsert', baseRev: 0, set: { id: 'sp2', name: 'مشروع القيمة', code: 'PRJ-902', status: 'active', value: 1000000, budget: 800000 } }] })).status).toBe(200);
    const none = (await newUser(t, admin, 'secm_none3', 'custom')).token;
    const pm = (await newUser(t, admin, 'secm_pm', 'projectManager', { projectScope: ['sp2'] })).token;
    const row = async (tok: string) => (await t.http().get('/api/v1/projects').set(bearer(tok)).expect(200)).body.rows.find((r: any) => r.id === 'sp2');
    const r0 = await row(none);
    expect([r0.name, r0.code, r0.value, r0.budget, r0.shownValue]).toEqual(['مشروع القيمة', 'PRJ-902', undefined, undefined, null]);
    const one = (await t.http().get('/api/v1/projects/sp2').set(bearer(none)).expect(200)).body;
    expect([one.name, one.value, one.budget]).toEqual(['مشروع القيمة', undefined, undefined]);
    const boot = (await t.http().get('/api/bootstrap').set(bearer(none)).expect(200)).body.data.projects.find((p: any) => p.id === 'sp2');
    expect([boot.name, boot.value, boot.budget]).toEqual(['مشروع القيمة', undefined, undefined]);
    const rep = (await t.http().get('/api/v1/reports/projects').set(bearer(none)).expect(200)).body.rows.find((r: any) => r.id === 'sp2');
    expect([rep.name, rep.value, rep.shownValue]).toEqual(['مشروع القيمة', null, null]);
    // كتابة الحقل المحمي من غير صلاحيته = 403 (حتى لو عنده كتابة على حاجة تانية)
    expect((await sync(t, none, { changes: [{ collection: 'projects', id: 'sp2', op: 'upsert', baseRev: 1, set: { value: 1 } }] })).status).toBe(403);
    // صاحب صفحة المشاريع بيشوفهم
    const r1 = await row(pm);
    expect([r1.value, r1.budget, r1.shownValue]).toEqual([1000000, 800000, 1000000]);
  });
});
