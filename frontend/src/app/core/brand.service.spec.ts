import { setIdentity } from './company-identity';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { BrandService } from './brand.service';

describe('brand', () => {
  beforeEach(() => {
    localStorage.removeItem('mb.company');
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  });
  afterEach(() => { localStorage.removeItem('mb.company'); setIdentity({}); });

  it('loads the company name, remembers it for the login page, and forgets it when emptied', async () => {
    const brand = TestBed.inject(BrandService);
    const http = TestBed.inject(HttpTestingController);
    expect(brand.company()).toBe('');
    let p = brand.refresh();
    http.expectOne('/api/v1/brand').flush({ companyName: ' شركة النور ' });
    await p;
    expect(brand.company()).toBe('شركة النور');
    expect(localStorage.getItem('mb.company')).toBe('شركة النور');
    http.expectOne('/api/v1/brand/print').flush({ companyNameEn: 'Al Nour', companyPrintFooter: 'شكرا' });
    await Promise.resolve(); await Promise.resolve();
    expect(brand.print()).toEqual({ companyNameEn: 'Al Nour', companyPrintFooter: 'شكرا' });
    p = brand.refresh();
    http.expectOne('/api/v1/brand').flush({ companyName: '' });
    await p;
    expect(brand.company()).toBe('');
    expect(localStorage.getItem('mb.company')).toBeNull();
  });

  it('keeps the last known name when the server does not answer', async () => {
    localStorage.setItem('mb.company', 'شركة النور');
    const brand = TestBed.inject(BrandService);
    const http = TestBed.inject(HttpTestingController);
    expect(brand.company()).toBe('شركة النور');
    const p = brand.refresh();
    http.expectOne('/api/v1/brand').error(new ProgressEvent('error'));
    await p;
    expect(brand.company()).toBe('شركة النور');
  });
});
