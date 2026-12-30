import { dressCards, dressLists } from './card-dress';

const page = (html: string) => { document.body.innerHTML = `<div class="lx-root"><div class="lx"><div class="shell-body">${html}</div></div></div>`; dressCards('/app/equipment'); };
const syms = () => [...document.querySelectorAll<HTMLElement>('[data-sym]')].map((c) => c.dataset['sym']);
const card = (l: string) => `<div class="stat-card"><div class="num">5</div><div class="lbl">${l}</div></div>`;

describe('dressCards', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  it('gives boards, stat cards and section cards a drawing without touching their text', () => {
    page(`<div class="entity-dept-boards"><button class="board-card"><div class="board-card-icon">📋</div><div class="num">10</div><div class="lbl">الكل</div></button></div>
      <div class="sc-row"><div class="sc-card"><span class="sc-ico">📋</span><div class="sc-body"><div class="sc-num">3</div><div class="sc-lbl">توافر السيارات</div></div></div></div>
      <div class="stats-row">${card('الإجمالي')}</div><div class="board-grid"><button class="board-card"><div class="board-card-title">سلة المهملات</div></button></div>`);
    expect(syms()).toEqual(['keys', 'parking', 'sum', 'trash']);
    expect(document.querySelector<HTMLElement>('.stat-card')!.style.getPropertyValue('--ic')).toMatch(/^url\("data:image\/svg\+xml,/);
    expect(document.querySelector('.board-card')!.textContent).toBe('📋10الكل');
  });
  it('joins the band to the page header right above it, and only then', () => {
    page(`<div class="page-header"><h2 class="page-title">أ</h2></div><div class="stats-row" id="a">${card('عقود')}</div><p>x</p><div class="stats-row" id="b">${card('بنود')}</div>`);
    expect(document.querySelector<HTMLElement>('#a')!.dataset['cards']).toBe('joined');
    expect(document.querySelector('.page-header')!.hasAttribute('data-cards-head')).toBe(true);
    expect(document.querySelector<HTMLElement>('#b')!.dataset['cards']).toBe('band');
    document.querySelector('#a')!.before(document.createElement('p')); dressCards('/app/x');
    expect(document.querySelector('.page-header')!.hasAttribute('data-cards-head')).toBe(false);
  });
  it('hangs section tabs from the header, leaves the second row plain and keeps cards under tabs without a band', () => {
    page(`<div class="page-header"><h2 class="page-title">أ</h2></div><div class="board-grid tk-tabs"><button class="board-card on"><div class="lbl">العمال</div></button><button class="board-card"><div class="lbl">السائقون</div></button></div>
      <div class="board-grid tk-secs"><button class="board-card"><span class="board-card-title">الكل</span></button></div><div class="stats-row">${card('الإجمالي')}</div>`);
    const tabs = document.querySelector<HTMLElement>('.tk-tabs')!;
    expect([tabs.dataset['tabs'], tabs.dataset['cards'], document.querySelector<HTMLElement>('.stats-row')!.dataset['cards']]).toEqual(['joined', undefined, 'plain']);
    expect(syms()).toEqual(['helmet', 'wheel', 'sum']);
    expect(document.querySelector('.page-header')!.hasAttribute('data-cards-head')).toBe(true);
  });
  it('gives plain button tabs a drawing, also inside a child component, and a band when there is no header above', () => {
    page(`<div class="page"><div class="page-header"><h2 class="page-title">أ</h2></div><app-x><div class="tk-tabs"><button class="btn btn-primary">علينا</button><button class="btn">لنا</button></div></app-x><p>x</p><div class="tk-tabs" id="b"><a class="active">الملف</a><a>كشف الحساب</a></div></div>`);
    expect(syms()).toEqual(['fromUs', 'toUs', 'folder', 'ledger']);
    expect([...document.querySelectorAll<HTMLElement>('.tk-tabs')].map((t) => t.dataset['tabs'])).toEqual(['joined', 'band']);
    expect(document.querySelector('.tk-tabs')!.textContent).toBe('علينالنا');
  });
  it('splits the cards into rows that differ by one card at most, for every number that fits in a row', () => {
    const rows = (n: number, fit: number) => {
      page(`<div class="stats-row">${card('بند').repeat(n)}</div>`);
      return [...document.querySelectorAll<HTMLElement>('.stat-card')].map((c) => c.style.getPropertyValue('--k' + fit)).join('');
    };
    expect([rows(5, 5), rows(5, 4), rows(5, 2)]).toEqual(['55555', '33322', '22221']);
    expect([rows(6, 5), rows(7, 5), rows(7, 3)]).toEqual(['333333', '4444333', '3332222']);
    expect([rows(10, 5), rows(10, 4), rows(1, 5), rows(2, 3)]).toEqual(['5555555555', '4444333333', '1', '22']);
  });
  it('tells the strip how long its longest amount is, and follows the amount when it changes', () => {
    page(`<div class="stats-row"><div class="stat-card"><div class="num">7</div><div class="lbl">عدد</div></div><div class="stat-card"><div class="num"> 12,500,000.00
      <span>ج.م</span></div><div class="lbl">قيمة</div></div></div><div class="sp-cards"><div class="sp-card"><b>1,250.00</b><span>دفعات</span></div></div>`);
    const len = (s: string) => document.querySelector<HTMLElement>(s)!.style.getPropertyValue('--len');
    expect([len('.stats-row'), len('.sp-cards')]).toEqual(['17', '8']);
    document.querySelectorAll('.num')[1].textContent = '900.00 ج.م'; dressCards();
    expect(len('.stats-row')).toBe('10');
  });
  it('on a phone gives a card with a long amount a row of its own, so its number and the others stay readable', () => {
    const phone = (...sums: string[]) => { page(`<div class="stats-row">${sums.map((s) => `<div class="stat-card"><div class="num">${s}</div><div class="lbl">عدد</div></div>`).join('')}</div>`);
      const cards = [...document.querySelectorAll<HTMLElement>('.stat-card')]; return ['--k1', '--own'].map((k) => cards.map((c) => c.style.getPropertyValue(k)).join(' ')); };
    expect(phone('1', '1', '0', '12,500,000.00 ج.م', '1')).toEqual(['2 2 1 1 1', '1 1 1 17 1']);
    expect(phone('12,500,000.00', '125,000,000.00', '3')).toEqual(['2 2 1', '13 14 1']);
    expect(phone('1,250,000.00 ج.م', '7', '8')).toEqual(['1 2 2', '16 1 1']);
  });
  it('draws symbols in a list of known words only', () => {
    const list = (...x: string[]) => { document.body.innerHTML = `<div class="mbx-lst">${x.map((o) => `<div class="mbx-opt">${o}</div>`).join('')}</div>`; dressLists(); return syms(); };
    expect(list('كل الحالات', 'نشط', 'في إجازة', 'مستقيل', 'على المعاش')).toEqual(['all', 'pulse', 'umbrella', 'exit', 'chair']);
    expect(list('برج النيل', 'كمبوند الياسمين', 'أحمد', 'سارية')).toEqual(['', '', '', '']);
  });
  it('follows a changed name, and leaves the dashboard and person folders alone', () => {
    page(`<div class="stats-row">${card('عقود')}</div><div class="stats-row dashboard-stats">${card('بنود')}</div><div class="board-grid"><div class="board-card arch-folder-card"><div class="board-card-title">أحمد</div></div></div>`);
    expect(syms()).toEqual(['contract']);
    document.querySelector('.lbl')!.textContent = 'سجلات'; dressCards('/app/x'); expect(syms()).toEqual(['records']);
  });
});
