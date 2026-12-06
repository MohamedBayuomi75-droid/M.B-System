import { HttpClient, HttpHeaders, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { authInterceptor } from './auth.interceptor';
import { resetRetryKeys, retryKeyInterceptor } from './retry-key.interceptor';
import { SessionService } from './session.service';

/** 12.6: إعادة المحاولة من الشاشة بنفس المفتاح لما النتيجة مش معروفة، ومفيش خروج من الجلسة لما السيرفر مش متاح */
describe('12.6 retry key and outages', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  const URL = '/api/v1/supplier-payments';
  beforeEach(() => {
    resetRetryKeys();
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(withInterceptors([retryKeyInterceptor, authInterceptor])), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
  });
  afterEach(() => http.verify());
  const save = (body: unknown, key: string) => firstValueFrom(client.post(URL, body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) })).catch((e) => e);
  /** بيبعت حفظ وبيرد عليه، وبيرجّع المفتاح اللي اتبعت فعلًا */
  const attempt = async (body: unknown, key: string, reply: (r: ReturnType<HttpTestingController['expectOne']>) => void) => {
    const p = save(body, key);
    const req = http.expectOne(URL);
    const sent = req.request.headers.get('Idempotency-Key');
    reply(req);
    await p;
    return sent;
  };
  const ok = (r: ReturnType<HttpTestingController['expectOne']>) => r.flush({ id: 'p1' }, { status: 201, statusText: 'Created' });
  const lost = (r: ReturnType<HttpTestingController['expectOne']>) => r.error(new ProgressEvent('error'), { status: 0, statusText: '' });
  const err = (status: number, code: string) => (r: ReturnType<HttpTestingController['expectOne']>) => r.flush({ code }, { status, statusText: 'x' });
  const body = { supplierId: 's1', amount: '300' };

  it('no response, a 5xx or "still running": the next save of the same data reuses the first key', async () => {
    expect(await attempt(body, 'k1', lost)).toBe('k1');
    expect(await attempt(body, 'k2', err(503, 'SERVICE_UNAVAILABLE'))).toBe('k1');
    expect(await attempt(body, 'k3', err(409, 'IDEMPOTENCY_IN_PROGRESS'))).toBe('k1');
    expect(await attempt(body, 'k4', ok)).toBe('k1'); // السيرفر بيرجّع نفس الرد لو كانت اتسجّلت
    expect(await attempt(body, 'k5', ok)).toBe('k5'); // بعد النجاح: حفظ جديد = مفتاح جديد (حتى بنفس البيانات)
  });

  it('different data, a definite 4xx, or "outcome unknown" get a fresh key', async () => {
    expect(await attempt(body, 'a1', lost)).toBe('a1');
    expect(await attempt({ ...body, amount: '301' }, 'a2', ok)).toBe('a2'); // بيانات مختلفة
    expect(await attempt(body, 'a3', err(400, 'VALIDATION'))).toBe('a1'); // لسه نفس البيانات اللي نتيجتها مش معروفة
    expect(await attempt(body, 'a4', ok)).toBe('a4'); // الـ 400 مسح المفتاح
    expect(await attempt(body, 'b1', lost)).toBe('b1');
    expect(await attempt(body, 'b2', err(409, 'IDEMPOTENCY_UNKNOWN'))).toBe('b1');
    expect(await attempt(body, 'b3', ok)).toBe('b3'); // بعد «مش معروف»: المستخدم اتأكد، والمحاولة الجاية بمفتاح جديد
  });

  it('requests without a key are untouched', async () => {
    const p = firstValueFrom(client.post('/api/v1/x', body));
    const r = http.expectOne('/api/v1/x');
    expect(r.request.headers.has('Idempotency-Key')).toBe(false);
    r.flush({});
    await p;
  });

  it('the server is unreachable while refreshing: the session stays and there is no jump to the login page', async () => {
    const session = TestBed.inject(SessionService);
    const router = TestBed.inject(Router);
    const navs: unknown[] = [];
    router.navigate = ((...a: unknown[]) => { navs.push(a); return Promise.resolve(true); }) as Router['navigate'];
    const lp = session.login('a', 'b');
    http.expectOne('/api/auth/login').flush({ accessToken: 'AT', tokenType: 'Bearer', expiresIn: 900, user: { id: 'u1', username: 'a', role: 'admin', permissions: { pages: {} } } });
    await lp;
    const call = firstValueFrom(client.get('/api/v1/projects')).catch((e) => e);
    http.expectOne('/api/v1/projects').flush({ code: 'UNAUTHENTICATED' }, { status: 401, statusText: 'x' });
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush({ code: 'SERVICE_UNAVAILABLE' }, { status: 503, statusText: 'x' });
    const e = await call;
    expect(e.status).toBe(401);
    expect(session.token()).toBe('AT');
    expect(navs.length).toBe(0);
    // والرفض الحقيقي (401 من التجديد) لسه بيطلّع لصفحة الدخول
    const call2 = firstValueFrom(client.get('/api/v1/projects')).catch((x) => x);
    http.expectOne('/api/v1/projects').flush({ code: 'UNAUTHENTICATED' }, { status: 401, statusText: 'x' });
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush({ code: 'INVALID_REFRESH' }, { status: 401, statusText: 'x' });
    await call2;
    expect(session.token()).toBeNull();
    expect(navs.length).toBe(1);
  });
});
