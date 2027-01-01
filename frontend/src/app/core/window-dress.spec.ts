import { BOARD_ART } from '../features/board-art';
import { routes } from '../app.routes';
import { PAGE_ROUTES } from './page-routes';
import { dressWindows, windowArt } from './window-dress';

const win = (body: string, cls = '', page = 'shell-body') => {
  document.body.innerHTML = `<div class="lx"><div class="${page}"><div class="modal-overlay"><div class="modal ${cls}"><div class="modal-header"><h3>إضافة</h3><button class="modal-close">×</button></div><div class="modal-body">${body}</div></div></div></div></div>`;
  dressWindows('/suppliers');
  return document.querySelector('.modal-body')!;
};

describe('window drawing', () => {
  it('uses the drawing of the page the window opens from', () => {
    expect(windowArt('/suppliers')).toBe(BOARD_ART['ledger.suppliers'].svg);
    expect(windowArt('/app/projects/p1')).toBe(BOARD_ART['projects'].svg);
    expect(windowArt('/sites')).toBe(BOARD_ART['site'].svg);
    expect(windowArt('/nowhere')).toBe('');
  });
  it('is added once, before the close mark, and never on a confirmation', () => {
    win(''); dressWindows('/suppliers');
    expect(document.querySelectorAll('.win-art').length).toBe(1);
    expect(document.querySelector('.win-art')!.nextElementSibling!.className).toBe('modal-close');
    win('', 'app-confirm-modal');
    expect(document.querySelector('.win-art')).toBeNull();
  });
  it('is left out of the document preview, which opens over the page with its own dark header and no room for it', () => {
    win('', 'arc-wide', '');
    expect(document.querySelector('.win-art')).toBeNull();
  });
});

describe('field name on the edge of its box', () => {
  it('wraps the bare text of a label that holds its own input', () => {
    const b = win('<label>الاسم *<input class="input"></label>'); dressWindows('/suppliers');
    expect(b.querySelectorAll('.nb > .nb-t').length).toBe(1);
    expect(b.querySelector('.nb-t')!.textContent).toBe('الاسم *');
  });
  it('keeps following the text after Angular rewrites it', () => {
    const b = win('<label>الاسم<input></label>');
    b.querySelector('.nb-t')!.firstChild!.nodeValue = 'اسم المورد';
    expect(b.querySelector('label')!.textContent).toBe('اسم المورد');
  });
  it('marks a separate title followed by its control', () => {
    const b = win('<div class="field"><label>الهاتف</label><input></div><label class="gx-f"><span>النوع</span><select></select></label>');
    expect([...b.querySelectorAll('.nb > .nb-t')].map((x) => x.textContent)).toEqual(['الهاتف', 'النوع']);
  });
  it('leaves check boxes, wrapped controls and text without a control alone', () => {
    const b = win('<label><input type="checkbox"> فعّال</label><label>الفرع <!----><b>x</b><input></label><div class="field"><label>الحالة</label><b>مدفوع</b></div><label>نعم<input type="radio"></label>');
    expect(b.querySelector('.nb')).toBeNull();
  });
});

describe('names over a control inside a wrapper', () => {
  it('marks a name whose control shares its line with a button or another control', () => {
    const b = win('<div class="field"><label>المشروع</label><div class="ss-cell"><input></div></div><label class="gx-f"><span>المبلغ</span><span class="row"><input><button>كمية × سعر</button></span></label>');
    expect([...b.querySelectorAll('.nb > .nb-t')].map((x) => x.textContent)).toEqual(['المشروع', 'المبلغ']);
  });
  it('leaves a list or a table under its title alone', () => {
    const b = win('<div class="field"><label>الفواتير</label><div><label><input type="checkbox"> 1</label></div></div><div class="field"><label>البنود</label><div><table><tr><td><input></td></tr></table></div></div>');
    expect(b.querySelector('.nb')).toBeNull();
  });
});

describe('every entry page', () => {
  it('has a drawing for its windows', () => {
    const pages = PAGE_ROUTES.map((p) => p.path!).filter((p) => p && !['/dashboard', '/hr-home', '/alerts', '/approvals', '/payroll', '/assistant'].includes(p));
    expect(pages.filter((p) => !windowArt(p))).toEqual([]);
  });
  it('never shares its drawing with another page', () => {
    const paths = new Set([...PAGE_ROUTES.map((p) => p.path!), ...(routes.find((r) => r.children)?.children ?? []).filter((r) => r.loadComponent && !r.path!.includes(':')).map((r) => '/' + r.path)].filter(Boolean));
    paths.add('/person/worker/x'); paths.delete('/person'); // صفحة السجل بتاخد رسمة قسمها
    const by = new Map<string, string[]>();
    for (const p of paths) { const art = windowArt(p); if (art) by.set(art, [...(by.get(art) ?? []), p]); }
    expect([...by.values()].filter((x) => x.length > 1)).toEqual([]);
  });
});
