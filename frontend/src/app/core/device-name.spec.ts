import { deviceName } from './device-name';
describe('deviceName', () => {
  it('names the browser and the system, and never shows the raw line', () => {
    expect(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0')).toBe('Edge على ويندوز');
    expect(deviceName('Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36')).toBe('Chrome على أندرويد');
    expect(deviceName('curl/8.0')).toBe('جهاز غير معروف'); expect(deviceName(null)).toBe('جهاز غير معروف');
  });
});
