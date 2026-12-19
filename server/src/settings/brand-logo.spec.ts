import { deflateSync, crc32 } from 'zlib';
import { LOGO_SIZE, parseLogoPng, pngToIco } from './brand-logo';

export function makePng(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h, 0x7f);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('brand logo', () => {
  const good = makePng(LOGO_SIZE, LOGO_SIZE);

  it('accepts a 256x256 PNG and returns the exact bytes', () => {
    expect(parseLogoPng(good.toString('base64')).equals(good)).toBe(true);
  });

  it('rejects anything else: not a string, not base64, not PNG, wrong size, truncated, too big', () => {
    for (const bad of [undefined, 5, '', 'not base64!!', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64'),
      makePng(255, 256).toString('base64'), makePng(256, 128).toString('base64'), good.subarray(0, good.length - 5).toString('base64'),
      Buffer.concat([good, Buffer.alloc(250_000)]).toString('base64')]) {
      expect(() => parseLogoPng(bad)).toThrow();
    }
  });

  it('wraps the PNG into a valid single-image ICO (256 = 0 in the header)', () => {
    const ico = pngToIco(good);
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 1]);
    expect([ico[6], ico[7]]).toEqual([0, 0]);
    expect(ico.readUInt32LE(14)).toBe(good.length);
    expect(ico.readUInt32LE(18)).toBe(22);
    expect(ico.subarray(22).equals(good)).toBe(true);
  });
});
