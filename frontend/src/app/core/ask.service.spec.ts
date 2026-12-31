import { AskService } from './ask.service';

describe('AskService', () => {
  it('confirm is true on yes and false on back', async () => {
    const s = new AskService();
    const a = s.confirm({ title: 'حذف؟' }); s.current()!.done('');
    expect(await a).toBe(true); expect(s.current()).toBeNull();
    const b = s.confirm({ title: 'حذف؟' }); s.current()!.done(null);
    expect(await b).toBe(false);
  });
  it('prompt gives the text, and a second question answers the first with no', async () => {
    const s = new AskService();
    const first = s.prompt({ title: 'الاسم', input: { label: 'الاسم' } }), second = s.prompt({ title: 'تاني', input: { label: 'x' } });
    s.current()!.done('جديد');
    expect([await first, await second]).toEqual([null, 'جديد']);
  });
});
