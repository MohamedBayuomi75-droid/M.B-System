import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { describe, expect, it } from 'vitest';
import { MbOption, MbSelectComponent } from './mb-select.component';

@Component({ imports: [FormsModule, MbSelectComponent], template: `<mb-select inputId="x" [options]="opts" [(ngModel)]="v" />` })
class Host {
  v = 'b';
  opts: MbOption[] = [{ value: 'a', label: 'أ' }, { value: 'b', label: 'ب' }, { value: 'c', label: 'ج' }];
}

describe('MbSelectComponent', () => {
  it('shows the bound label, writes the hidden input, and picks an option via ngModel', async () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges(); await f.whenStable(); f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.mbs-v')!.textContent).toContain('ب');
    expect((el.querySelector('#x') as HTMLInputElement).value).toBe('b');
    (el.querySelector('.mbs-tr') as HTMLButtonElement).click(); f.detectChanges();
    const opts = el.querySelectorAll<HTMLElement>('.mbs-opt');
    expect(opts.length).toBe(3);
    expect(el.querySelector('.mbs-sb')).toBeNull(); // 5 خيارات أو أقل: من غير بحث
    opts[2].click(); f.detectChanges(); await f.whenStable();
    expect(f.componentInstance.v).toBe('c');
    expect(el.querySelector('.mbs-pnl')).toBeNull();
  });
});
