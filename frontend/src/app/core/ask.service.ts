import { Injectable, signal } from '@angular/core';

export interface AskOptions {
  title: string; text?: string; ok?: string; danger?: boolean;
  /** خانة واحدة في نفس النافذة (بدل prompt): بترجع النص */
  input?: { label: string; value?: string; type?: 'text' | 'password'; hint?: string; ltr?: boolean;
    /** أقل عدد حروف (1 لو مش مكتوب). `optional`: الفاضي مقبول. `lines`: خانة كبيرة للسبب والملاحظات */
    min?: number; optional?: boolean; lines?: number };
}
interface Pending extends AskOptions { done: (v: string | null) => void }

/** سؤال التأكيد الموحّد للبرنامج كله (بدل confirm وprompt بتوع المتصفح). النافذة نفسها في الهيكل */
@Injectable({ providedIn: 'root' })
export class AskService {
  readonly current = signal<Pending | null>(null);
  private open(o: AskOptions): Promise<string | null> {
    this.current()?.done(null);
    return new Promise((done) => this.current.set({ ...o, done: (v) => { this.current.set(null); done(v); } }));
  }
  /** true = وافق */
  async confirm(o: AskOptions): Promise<boolean> { return (await this.open(o)) !== null; }
  /** النص المكتوب، أو null لو رجع */
  prompt(o: AskOptions & Required<Pick<AskOptions, 'input'>>): Promise<string | null> { return this.open(o); }
  /** سبب (إلزامي 3 حروف على الأقل، إلا لو `optional`) لرفض أو إلغاء. null = المستخدم رجع */
  async reason(title: string, o: { text?: string; ok?: string; label?: string; optional?: boolean } = {}): Promise<string | null> {
    const v = await this.open({ title, text: o.text, ok: o.ok ?? 'تأكيد', danger: true, input: { label: o.label ?? 'السبب', optional: o.optional, min: 3, lines: 3 } });
    return v === null ? null : v.trim();
  }
}
