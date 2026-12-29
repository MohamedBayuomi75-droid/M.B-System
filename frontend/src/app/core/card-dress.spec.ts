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
