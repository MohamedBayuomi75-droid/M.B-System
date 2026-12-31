import { ConflictException, Injectable } from '@nestjs/common';
import { Money } from '../common/money';
import { FundsRepository, Tx } from './funds.repository';
import { isTreasuryAccount } from './gl-rules';

/** منع الصرف بأكتر من رصيد الخزنة/العُهدة/البنك (الدفعة 2) */
@Injectable()
export class FundsService {
  constructor(private readonly repo: FundsRepository) {}

  /** المتاح = المرحَّل ناقص الملتزم بيه */
  async available(accountId: string, em?: Tx): Promise<{ balance: Money; pending: Money; available: Money }> {
    const balance = Money.of(await this.repo.postedBalance(accountId, em)), pending = Money.of(await this.repo.committed(accountId, em));
    return { balance, pending, available: balance.minus(pending) };
  }
  /** دفعة من خزنة/بنك/عُهدة بعينها (من غير خزنة = مفيش حساب نقارن بيه) */
  async assertTreasury(em: Tx, treasuryId: string | null | undefined, amount: string | Money): Promise<void> {
    if (treasuryId) await this.assertFunds(em, await this.repo.accountIdOfTreasury(treasuryId, em), amount);
  }
  /** الشيك ورقة واحدة: رقمه مايتكررش على نفس البنك، لأي طرف */
  async assertChequeFree(em: Tx, bank: { treasuryId?: string | null; accountId?: string | null }, no: string): Promise<void> {
    const accountId = bank.accountId || (bank.treasuryId ? await this.repo.accountIdOfTreasury(bank.treasuryId, em) : null);
    if (accountId && (await this.repo.chequeUsed(accountId, no.trim(), em))) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_CHEQUE', message: `رقم الشيك «${no.trim()}» متسجّل قبل كده على نفس البنك` });
  }
  accountIdOfPayMethod(payMethod: string, payAccountId: string | null | undefined, em?: Tx): Promise<string | null> {
    if (payAccountId) return Promise.resolve(payAccountId);
    const key = ({ cash: 'cash.main', sites: 'cash.sites', bank: 'bank.current' } as Record<string, string>)[payMethod];
    return key ? this.repo.accountIdOfKey(key, em) : Promise.resolve(null);
  }
  /** حسابات الخزاين والبنوك والعُهد من ضمن حسابات معيّنة */
  async cashAccounts(ids: string[], em?: Tx): Promise<string[]> { return (await this.repo.accounts(ids, em)).filter(isTreasuryAccount).map((a) => a.id); }
  /** postedOnly: وقت الترحيل السند نفسه محسوب في الملتزم، فبنقارن بالمرحَّل */
  async assertFunds(em: Tx, accountId: string | null, amount: string | Money, postedOnly = false): Promise<void> {
    if (!accountId) return;
    const a = await this.repo.lock(accountId, em);
    if (!a) return;
    const x = await this.available(accountId, em);
    const have = postedOnly ? x.balance : x.available;
    const need = Money.of(typeof amount === 'string' ? amount : amount.toFixed());
    if (have.cmp(need.toFixed()) < 0) throw new ConflictException({ statusCode: 409, code: 'INSUFFICIENT_FUNDS', message: `الرصيد المتاح في «${a.name}» ${have.toFixed(2)} — أقل من المطلوب ${need.toFixed(2)}` });
  }
}
