import { Injectable, signal } from '@angular/core';

export interface AskOptions {
  title: string; text?: string; ok?: string; danger?: boolean;
  /** خانة واحدة في نفس النافذة (بدل prompt): بترجع النص */
  input?: { label: string; value?: string; type?: 'text' | 'password'; hint?: string; ltr?: boolean };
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
}
