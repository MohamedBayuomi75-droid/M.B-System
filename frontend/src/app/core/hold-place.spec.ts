import { holdPlaces, rememberPlaces } from './hold-place';

const show = (html: string) => { document.body.innerHTML = `<div class="lx">${html}</div>`; holdPlaces(); };
const held = () => document.querySelector<HTMLElement>('[data-hold]')!.style.getPropertyValue('--hold');

describe('places held for rows that are still loading', () => {
  beforeEach(() => localStorage.removeItem('mbHold'));
  afterEach(() => { document.body.innerHTML = ''; });
  it('gives the empty row the height it had when it was full, and does not remember an empty one', () => {
    show('<div id="wkCardsT" data-hold="wkCardsT"></div>'); rememberPlaces();
    expect([held(), localStorage.getItem('mbHold')]).toEqual(['', null]);
    show('<div id="wkCardsT"><i></i></div>');
    Object.defineProperty(document.getElementById('wkCardsT')!, 'offsetHeight', { value: 236 }); rememberPlaces();
    show('<div data-hold="wkCardsT"></div>');
    expect(held()).toBe('236px');
  });
});
