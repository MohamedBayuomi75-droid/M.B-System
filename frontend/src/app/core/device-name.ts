/** اسم مفهوم للجهاز من سطر المتصفح: «Chrome على Windows». للعرض بس */
export function deviceName(ua: string | null | undefined): string {
  const s = ua ?? '';
  const pick = (list: [RegExp, string][]) => list.find(([r]) => r.test(s))?.[1];
  const browser = pick([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]);
  const os = pick([[/iPhone|iPad/, 'آيفون / آيباد'], [/Android/, 'أندرويد'], [/Windows/, 'ويندوز'], [/Mac OS/, 'ماك'], [/Linux/, 'لينكس']]);
  return browser && os ? `${browser} على ${os}` : browser ?? os ?? 'جهاز غير معروف';
}
