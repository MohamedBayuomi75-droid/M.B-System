import { Directive, effect, ElementRef, inject, input } from '@angular/core';

/** عرض بس: قراءة الرقم العربي عشان العدّ والاختصار */
export const AR_NUM = /[٠-٩]+(?:٬[٠-٩]{3})*(?:٫[٠-٩]+)?/;
export const fromAr = (s: string) => Number(s.replace(/٬/g, '').replace('٫', '.').replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632)));
/** أول عدّ في الجلسة بس: أي تحديث بعده بيعرض الرقم على طول من غير عدّ (أخف على الجهاز) */
let firstPlay = 0;
/** الرقم بيعدّ لحد قيمته أول ما يظهر */
@Directive({ selector: '[dzCount]' })
export class CountUpDirective {
  readonly dzCount = input.required<string>();
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  constructor() {
    effect((onCleanup) => {
      const text = this.dzCount(), node = this.el.nativeElement, m = AR_NUM.exec(text);
      node.textContent = text;
      if (!m || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (!firstPlay) firstPlay = performance.now(); else if (performance.now() - firstPlay > 1500) return;
      const end = fromAr(m[0]), digits = m[0].split('٫')[1]?.length ?? 0, start = performance.now();
      let frame = 0;
      const step = (now: number) => {
        const p = Math.min(1, (now - start) / 350);
        node.textContent = p === 1 ? text : text.replace(m[0], (end * p).toLocaleString('ar-EG', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
        if (p < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
      onCleanup(() => cancelAnimationFrame(frame));
    });
  }
}
