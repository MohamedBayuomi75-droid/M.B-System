/**
 * سكربت صغير (.cmd) بينزّله المستخدم من البرنامج: بيحمّل أيقونة اللوجو من السيرفر ده ويعمل على سطح المكتب
 * اختصار «M.B System» بيفتح البرنامج. بيشتغل على أي جهاز ويندوز على الشبكة (التثبيت كتطبيق من المتصفح مش متاح على http).
 * العنوان بيتقبّل بس بشكل http(s)://host[:port] عشان ماحدش يحقن أوامر في السكربت.
 */
const ORIGIN = /^https?:\/\/[A-Za-z0-9.\-]+(:\d{1,5})?$/;

export function shortcutInstaller(origin: string): string {
  if (!ORIGIN.test(origin)) throw new Error('bad origin');
  const url = `${origin}/app/`;
  return [
    '@echo off',
    'rem M.B System - creates a desktop shortcut with the company logo',
    'set "D=%LOCALAPPDATA%\\MB-System"',
    'if not exist "%D%" mkdir "%D%"',
    `powershell -NoProfile -Command "Invoke-WebRequest '${origin}/api/v1/brand/icon.ico' -OutFile '%D%\\mb-system.ico' -UseBasicParsing"`,
    'if not exist "%D%\\mb-system.ico" (echo Could not download the icon from the server. & pause & exit /b 1)',
    'for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "[Environment]::GetFolderPath(\'Desktop\')"`) do set "DESK=%%P"',
    '(',
    '  echo [InternetShortcut]',
    `  echo URL=${url}`,
    '  echo IconFile=%D%\\mb-system.ico',
    '  echo IconIndex=0',
    ') > "%DESK%\\M.B System.url"',
    'echo Done. The M.B System icon is now on your desktop.',
    'pause',
    '',
  ].join('\r\n');
}

/** ينزّل السكربت كملف من المتصفح */
export function downloadShortcutInstaller(origin: string = location.origin) {
  const blob = new Blob([shortcutInstaller(origin)], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'Install-MB-System-icon.cmd';
  a.click();
  URL.revokeObjectURL(a.href);
}
