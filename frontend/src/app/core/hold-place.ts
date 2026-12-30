/**
 * مكان محجوز لصف كروت أو أقسام لسه بياناته ما وصلتش، عشان الجدول والفلاتر ماتتزقش لتحت أول ما يظهر (شكل بس).
 * الصفحة بتحط `data-hold="<id الصف>"` طول ما الصف فاضي، والارتفاع بيبقى زي آخر مرة ظهر فيها على نفس عرض الشاشة. التنسيق في styles.scss («مكان محجوز»).
 */
const STORE = 'mbHold';
const seen = new Map<string, string>(); // الصف ← مفتاحه: كل صفحة ليها ارتفاعها، حتى لو بتشارك نفس الشاشة (موظفين/سائقين/مشرفين)
let sizes: Record<string, number> | null = null;
const read = (): Record<string, number> => {
  if (!sizes) { try { sizes = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, number>; } catch { sizes = {}; } }
  return sizes;
};
const keyOf = (id: string) => `${location.pathname}|${id}|${Math.round(window.innerWidth / 50)}`;

/** قبل الرسم: كل صف مستني بياناته بياخد ارتفاعه المعروف */
export function holdPlaces() {
  document.querySelectorAll<HTMLElement>('.lx [data-hold]').forEach((row) => {
    const id = row.dataset['hold']!, key = keyOf(id);
    seen.set(id, key);
    const h = read()[key], v = h ? h + 'px' : '';
    if (row.style.getPropertyValue('--hold') !== v) row.style.setProperty('--hold', v);
  });
}

/** بعد ما الصفحة تهدى: ارتفاع الصف وهو مليان بيتحفظ للمرة الجاية */
export function rememberPlaces() {
  let changed = false;
  for (const [id, key] of seen) {
    const row = document.getElementById(id), h = row && !row.hasAttribute('data-hold') && row.firstElementChild ? row.offsetHeight : 0;
    if (h && key === keyOf(id) && read()[key] !== h) { read()[key] = h; changed = true; }
  }
  if (changed) { try { localStorage.setItem(STORE, JSON.stringify(sizes)); } catch { /* التخزين مش متاح: لجلسة الصفحة بس */ } }
}
