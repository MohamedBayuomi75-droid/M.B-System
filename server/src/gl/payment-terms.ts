import { BadRequestException } from '@nestjs/common';
import { Money } from '../common/money';
import { CHEQUE, TRANSFER } from './payment-lines';

/** طرق الدفع اللي بتتكتب في سندات الصرف */
export const METHODS = ['نقدي', TRANSFER, CHEQUE] as const;
/** طريقة الدفع زي ما اتكتبت في السند. kind: نوع الخزنة المختارة (bank / cash / custody)، أو null لو مفيش خزاين متعرّفة */
export interface PaymentTermsInput { method?: string; kind: string | null; chequeNo?: string; bankFee?: string }
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

/** شروط طريقة الدفع في كل سندات الصرف: الشيك على بنك ومعاه رقمه، والعمولة مع التحويل من بنك بس */
export function paymentTerms(x: PaymentTermsInput): { cheque: boolean; fee: Money } {
  const cheque = x.method === CHEQUE, fee = Money.of(x.bankFee || '0');
  if (cheque && x.kind && x.kind !== 'bank') throw bad('CHEQUE_NEEDS_BANK', 'الشيك بيتسحب على بنك — اختار حساب البنك مش الخزنة');
  if (cheque && !(x.chequeNo ?? '').trim()) throw bad('VALIDATION', 'اكتب رقم الشيك');
  if (!fee.isZero() && (cheque || x.kind !== 'bank' || (x.method && x.method !== TRANSFER))) throw bad('FEE_NEEDS_TRANSFER', 'العمولة البنكية مع «تحويل بنكي» من حساب بنك بس');
  return { cheque, fee };
}
