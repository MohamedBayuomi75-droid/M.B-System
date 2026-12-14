import { TestBed } from '@angular/core/testing';
import { backStep } from './back-step';

describe('backStep', () => {
  const make = () => {
    let level = 'boards';
    const restored: string[] = [];
    const step = TestBed.runInInjectionContext(() => backStep(() => ({ level }), (s) => { level = s.level; restored.push(s.level); }));
    return { step, restored, set: (v: string) => { level = v; } };
  };
  const pop = (state: unknown) => window.dispatchEvent(new PopStateEvent('popstate', { state }));

  it('records the step and restores the previous one on popstate', async () => {
    const t = make();
    t.step.push(() => t.set('list'));
    expect(history.state.drill.s).toEqual({ level: 'list' });
    pop({ drill: { path: location.pathname, s: { level: 'boards' } } });
    expect(t.restored).toEqual(['boards']);
  });
  it('waits for an async step that changes state after awaiting, and ignores other pages', async () => {
    const t = make();
    const before = history.length;
    t.step.push(async () => { await Promise.resolve(); t.set('folder'); });
    await new Promise((r) => setTimeout(r, 0));
    expect(history.length).toBe(before + 1);
    pop({ drill: { path: '/other', s: { level: 'x' } } });
    expect(t.restored).toEqual([]);
  });
});
