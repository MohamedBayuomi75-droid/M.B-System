import { shortcutInstaller } from './desktop-shortcut';

describe('desktop shortcut installer', () => {
  const s = shortcutInstaller('http://192.168.1.20:3000');

  it('points the shortcut at this server and takes the icon from it', () => {
    expect(s).toContain('http://192.168.1.20:3000/app/');
    expect(s).toContain('http://192.168.1.20:3000/api/v1/brand/icon.ico');
    expect(s).toContain('IconFile=');
    expect(s).toContain('M.B System.url');
  });

  it('is plain ASCII with Windows line endings, so it runs on any PC', () => {
    expect(/^[\x00-\x7f]*$/.test(s)).toBe(true);
    expect(s.split('\n').every((l, i, a) => i === a.length - 1 || l.endsWith('\r'))).toBe(true);
  });

  it('refuses to put anything odd into the script', () => {
    expect(() => shortcutInstaller('http://x"&calc&"')).toThrow();
    expect(() => shortcutInstaller('javascript:alert(1)')).toThrow();
  });
});
