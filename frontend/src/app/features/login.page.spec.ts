import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { LoginPage } from './login.page';

const KEY = 'mb.lastUser';

describe('login page', () => {
  const create = () => {
    const f = TestBed.createComponent(LoginPage);
    f.detectChanges();
    return { f, page: f.componentInstance, el: f.nativeElement as HTMLElement };
  };
  beforeEach(() => {
    localStorage.removeItem(KEY); localStorage.removeItem('mb.company');
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });
  afterEach(() => localStorage.removeItem(KEY));

  it('shows the M.B System name and keeps the ids the browser tests use', () => {
    const { el } = create();
    expect(el.textContent).toContain('M.B System');
    for (const id of ['loginForm', 'username', 'password', 'loginError', 'loginBtn']) expect(el.querySelector('#' + id)).not.toBeNull();
  });

  it('shows the remembered company name big and M.B System small under it, with the contracting tagline', () => {
    localStorage.setItem('mb.company', 'شركة النور');
    const { el } = create();
    expect(el.querySelector('h1')!.textContent).toContain('شركة النور');
    expect(el.querySelector('.sys')!.textContent).toContain('M.B System');
    expect(el.querySelector('aside')!.textContent).toContain('المقاولات');
    expect(el.querySelector('aside')!.textContent).not.toContain('الحصر');
    localStorage.removeItem('mb.company');
  });

  it('the engineer covers its eyes on the password and peeks when it is shown', () => {
    const { page } = create();
    page.onPassword();
    expect(page.mood()).toBe('cover');
    page.toggleShow();
    expect(page.mood()).toBe('peek');
  });

  it('greets the remembered user by first name, and «يا هندسة» after «مش أنا»', () => {
    localStorage.setItem(KEY, JSON.stringify({ username: 'boss', name: 'محمد بيومى', roleLabel: 'مدير النظام' }));
    const { page } = create();
    expect(page.say()).toContain('يا محمد');
    expect(page.say()).not.toContain('بيومى');
    page.forget();
    expect(page.say()).toContain('يا هندسة');
  });

  it('shows a name equal to the role once, greets «يا هندسة», and «حساب تاني» clears', () => {
    localStorage.setItem(KEY, JSON.stringify({ username: 'boss', name: 'مدير النظام', roleLabel: 'مدير النظام' }));
    const { f, page, el } = create();
    const chip = el.querySelector('.chip')!;
    expect(chip.textContent!.split('مدير النظام').length - 1).toBe(1);
    expect(chip.textContent).toContain('متابعة كـ');
    expect(page.say()).toContain('يا هندسة');
    chip.querySelector('button')!.click();
    f.detectChanges();
    expect(page.username).toBe('');
    expect(document.activeElement).toBe(el.querySelector('#username'));
  });

  it('shows whether the server answers', () => {
    const { f, el } = create();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/health').flush({});
    f.detectChanges();
    expect(el.querySelector('.net')!.textContent).toContain('متصل بالسيرفر');
    f.componentInstance.ping();
    http.expectOne('/api/health').error(new ProgressEvent('error'));
    f.detectChanges();
    expect(el.querySelector('.net')!.textContent).toContain('السيرفر مش متاح');
  });

  it('eyes follow the pointer only while idle', () => {
    const { page } = create();
    page.follow({ clientX: 500, clientY: 0 } as PointerEvent);
    expect(page.eyes()).toContain('translate(');
    page.onPassword();
    expect(page.eyes()).toBe('');
    page.rest();
    expect(page.mood()).toBe('idle');
  });

  it('smiles quietly, laughs with teeth only after login, and says the office is ready after login', () => {
    const { f, page, el } = create();
    expect(el.querySelector('.teeth')).toBeNull();
    page.mood.set('happy');
    f.detectChanges();
    expect(el.querySelector('.teeth')).not.toBeNull();
    expect(page.say()).toContain('أهلاً بيك، مكتبك جاهز');
  });

  it('wrong password: sad, clears the password, remembers nothing', async () => {
    const { page } = create();
    page.username = 'u'; page.password = 'x';
    const done = page.submit();
    TestBed.inject(HttpTestingController).expectOne('/api/auth/login').flush({ message: 'بيانات غلط' }, { status: 401, statusText: 'Unauthorized' });
    await done;
    expect(page.mood()).toBe('sad');
    expect(page.password).toBe('');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('success: remembers the user (never the password), and «مش أنا» forgets', async () => {
    const { page } = create();
    page.username = 'boss'; page.password = 'secret-value';
    const done = page.submit();
    TestBed.inject(HttpTestingController).expectOne('/api/auth/login')
      .flush({ accessToken: 'AT', tokenType: 'Bearer', expiresIn: 900, user: { name: 'المدير', username: 'boss', roleLabel: 'مدير النظام' } });
    await done;
    expect(page.mood()).toBe('happy');
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ username: 'boss', name: 'المدير', roleLabel: 'مدير النظام' });
    const next = create();
    expect(next.page.username).toBe('boss');
    expect(next.el.textContent).toContain('مدير النظام');
    next.page.forget();
    expect(next.page.username).toBe('');
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
