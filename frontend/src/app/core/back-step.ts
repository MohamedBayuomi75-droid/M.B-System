import { DestroyRef, inject } from '@angular/core';
import { Router } from '@angular/router';

/**
 * رجوع المتصفح خطوة واحدة جوه الصفحة (لوحات ← قايمة ← مجلد) من غير أزرار رجوع: كل دخول بيتسجل في history.state
 * تحت مسار الصفحة، وpopstate بيرجّع الحالة اللي قبلها. تتنادى من سياق الإنشاء (field initializer).
 */
export function backStep<S extends object>(read: () => S, restore: (s: S) => void) {
  const path = location.pathname;
  // الصفحة اتعملت من رجوع المتصفح؟ (فتح جديد أو تحديث بيبدأ من الأول)
  const viaBack = inject(Router).getCurrentNavigation()?.trigger === 'popstate';
  const stored = (state: any): S | null => (state?.drill?.path === path ? (state.drill.s as S) : null);
  const entry = (s: S) => ({ ...history.state, drill: { path, s } });
  const onPop = (e: PopStateEvent) => { const s = stored(e.state); if (s && location.pathname === path) restore(s); };
  window.addEventListener('popstate', onPop);
  inject(DestroyRef).onDestroy(() => window.removeEventListener('popstate', onPop));
  return {
    /** الحالة المحفوظة في المدخل الحالي (الرجوع من صفحة تانية بيعيد إنشاء المكوّن) */
    saved: (): S | null => (viaBack ? stored(history.state) : null),
    /** نفّذ خطوة دخول وسجّلها؛ لو ما غيّرتش حاجة (فشل) مابتتسجلش */
    push(change: () => unknown): void {
      const before = read();
      history.replaceState(entry(before), '');
      const record = () => { const after = read(); if (JSON.stringify(after) !== JSON.stringify(before)) history.pushState(entry(after), ''); };
      const r = change();
      if (r instanceof Promise && JSON.stringify(read()) === JSON.stringify(before)) void r.then(record);
      else record();
    },
  };
}
