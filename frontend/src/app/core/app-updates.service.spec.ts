import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { AppUpdates, buildOf } from './app-updates.service';

const page = (v: string) => `<link rel="stylesheet" href="styles-${v}.css"></head><script src="main-${v}.js" type="module"></script>`;

describe('new version of the app', () => {
  let reloads: number, served: string, updates: AppUpdates;
  beforeEach(() => {
    sessionStorage.clear(); reloads = 0; served = page('AAAAAAAA');
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => served }));
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: SwUpdate, useValue: { isEnabled: false } }] });
    updates = TestBed.inject(AppUpdates);
    updates.current = 'main-AAAAAAAA.js|styles-AAAAAAAA.css';
    updates.reload = () => { reloads++; };
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads the version from the page, and none from a development or broken page', () => {
    expect(buildOf(page('BBBBBBBB'))).toBe('main-BBBBBBBB.js|styles-BBBBBBBB.css');
    expect([buildOf('<script src="main.js">'), buildOf('Not Found')]).toEqual(['', '']);
  });
  it('does nothing while the version is the same or the server is away', async () => {
    await updates.check();
    served = 'Not Found'; await updates.check();
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); }); await updates.check();
    expect([reloads, updates.ready()]).toEqual([0, false]);
  });
  it('opens the new version by itself when nobody has touched the page', async () => {
    served = page('BBBBBBBB'); await updates.check();
    expect([reloads, updates.ready()]).toEqual([1, false]);
  });
  it('asks first when the person is working', async () => {
    updates.touched = true; served = page('BBBBBBBB'); await updates.check();
    expect([reloads, updates.ready()]).toEqual([0, true]);
    await updates.apply();
    expect(reloads).toBe(1);
  });
  it('never reloads by itself twice for the same version', async () => {
    served = page('BBBBBBBB'); await updates.check(); await updates.check();
    expect([reloads, updates.ready()]).toEqual([1, true]);
  });
  it('hides the notice until the next version when put off', async () => {
    updates.touched = true; served = page('BBBBBBBB'); await updates.check();
    updates.later(); await updates.check();
    expect(updates.ready()).toBe(false);
    served = page('CCCCCCCC'); await updates.check();
    expect(updates.ready()).toBe(true);
  });
});
