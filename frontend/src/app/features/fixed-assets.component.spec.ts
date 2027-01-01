import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FixedAssetsComponent } from './fixed-assets.component';

/** بيع الأصل: الحساب والحفظ على اللي مكتوب في الخانات بالظبط */
describe('selling a fixed asset', () => {
  const API = '/api/v1/fixed-assets', asset = { id: 'a1', code: 'FA-00001', name: 'حفار', rev: 3 };
  const calc = (gain: string, loss: string) => ({ cost: '12000', accumulated: '1000', nbv: '11000', gain, loss });
  let http: HttpTestingController;
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  const open = async () => {
    const f = TestBed.createComponent(FixedAssetsComponent), el = f.nativeElement as HTMLElement;
    f.detectChanges();
    http.expectOne(`${API}/options`).flush({ openingDate: null, categories: [], centers: [], equipment: [], suppliers: [] }); await settle();
    for (const r of http.match(() => true)) {
      const u = r.request.url;
      r.flush(u === API ? { cards: { count: 0, cost: '0', accumulated: '0', nbv: '0', pending: 0 }, can: {}, rows: [] } : u.endsWith('/payments') ? { open: [], rows: [], can: {} } : { rows: [] });
    }
    await settle(); f.componentInstance.openDispose(asset); await settle(); f.detectChanges(); await f.whenStable();
    const one = (s: string) => el.querySelector<HTMLInputElement>(s)!;
    /** كتابة من غير أي رسم للشاشة قبلها ولا بعدها */
    const type = (s: string, v: string) => { const x = one(s); x.value = v; x.dispatchEvent(new Event('input')); };
    const asked = (): TestRequest[] => http.match((q) => q.url === `${API}/a1/disposal-preview`);
    const draw = async () => { await settle(); f.detectChanges(); await f.whenStable(); };
    return { one, type, asked, draw, text: (s: string) => el.querySelector(s)?.textContent!.trim() ?? '' };
  };
  const sent = (r: TestRequest) => [r.request.params.get('date'), r.request.params.get('proceeds')];
  beforeEach(() => { TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] }); http = TestBed.inject(HttpTestingController); });
  afterEach(() => http.verify());

  it('an amount typed at the moment an answer arrives is still what gets worked out and saved', async () => {
    const w = await open(); w.asked()[0].flush(calc('0', '11000')); await w.draw();
    w.type('#dsDate', '2027-02-05');
    const [forDate] = w.asked(); expect(sent(forDate)).toEqual(['2027-02-05', '0']);
    forDate.flush(calc('0', '11000')); await settle(); // الرد وصل، والشاشة لسه مااترسمتش
    w.type('#dsAmount', '11500');
    const [forAmount] = w.asked(); expect(sent(forAmount)).toEqual(['2027-02-05', '11500']);
    forAmount.flush(calc('500', '0')); await w.draw();
    expect([w.one('#dsDate').value, w.one('#dsAmount').value, w.text('#dsResult')]).toEqual(['2027-02-05', '11500', expect.stringContaining('ربح (4211)500.00')]);
    w.one('#btnSaveDs').click();
    const save = http.expectOne({ method: 'POST', url: `${API}/a1/disposals` }); expect(save.request.body).toMatchObject({ rev: 3, kind: 'بيع', date: '2027-02-05', proceeds: '11500' });
    save.flush({ message: 'مرفوض' }, { status: 400, statusText: 'Bad Request' }); await w.draw();
    expect(w.one('#dsAmount').value).toBe('11500');
  });

  it('an old answer never covers a newer one, and a refusal shows its reason and locks saving', async () => {
    const w = await open(); const [first] = w.asked();
    w.type('#dsAmount', '900'); const [second] = w.asked();
    second.flush({ message: 'شغّل الإهلاك الأول' }, { status: 400, statusText: 'Bad Request' }); await w.draw();
    first.flush(calc('0', '11000')); await w.draw();
    expect([w.text('#dsErr'), w.text('#dsResult'), w.one('#btnSaveDs').disabled]).toEqual(['شغّل الإهلاك الأول', '', true]);
  });
});
