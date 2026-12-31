import { AskService } from './ask.service';

describe('AskService', () => {
  it('confirm is true on yes and false on back', async () => {
    const s = new AskService();
    const a = s.confirm({ title: 'حذف؟' }); s.current()!.done('');
    expect(await a).toBe(true); expect(s.current()).toBeNull();
    const b = s.confirm({ title: 'حذف؟' }); s.current()!.done(null);
    expect(await b).toBe(false);
  });
  it('reason is trimmed, needs three letters unless optional, and null means back', async () => {
    const s = new AskService();
    const a = s.reason('إلغاء'); expect(s.current()!.input).toMatchObject({ min: 3, lines: 3 }); s.current()!.done('  غلط ');
    expect(await a).toBe('غلط');
    const b = s.reason('فك', { optional: true }); expect(s.current()!.input!.optional).toBe(true); s.current()!.done('');
    expect(await b).toBe('');
    const c = s.reason('إلغاء'); s.current()!.done(null);
    expect(await c).toBeNull();
  });
  it('prompt gives the text, and a second question answers the first with no', async () => {
    const s = new AskService();
    const first = s.prompt({ title: 'الاسم', input: { label: 'الاسم' } }), second = s.prompt({ title: 'تاني', input: { label: 'x' } });
    s.current()!.done('جديد');
    expect([await first, await second]).toEqual([null, 'جديد']);
  });
});
