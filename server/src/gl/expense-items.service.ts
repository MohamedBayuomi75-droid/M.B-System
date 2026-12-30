import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { COST_TYPES, guideOf, isExpenseItemAccount, itemDefaults, lockedMessage, manualEntryOf } from './expense-items-rules';
import { ExpenseItemsRepository } from './expense-items.repository';
import type { UpdateExpenseItemDto } from './gl.dto';
import { GlRepository } from './gl.repository';
import type { J } from './gl-rules';

const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });

/**
 * خصائص بنود المصروفات على الدليل: كل حساب مصروف تحليلي تحت 51 و52 و54 = بند. الجدول بيحمل الخصائص بس،
 * والحساب نفسه (الكود والاسم والإيقاف) يفضل في الدليل — تغييره من هناك مابيحتاجش أي تعديل هنا.
 */
@Injectable()
export class ExpenseItemsService {
  constructor(private readonly repo: ExpenseItemsRepository, private readonly gl: GlRepository, private readonly tx: TransactionRunner) {}
  private assert(u: AuthUser, action: 'view' | 'edit') {
    if (!hasPagePermission(u.permissions, 'gl.accounts', action)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }

  private view(a: J, s: J | null, names: Map<string, J>) {
    const d = itemDefaults(a as never);
    const path: string[] = [];
    for (let c: J | undefined = a; c; c = c.parent_id ? names.get(c.parent_id) : undefined) path.unshift(c.name);
    const costType = s?.cost_type ?? d.costType;
    return {
      accountId: a.id, code: a.code, name: a.name, path: path.join(' › '), configured: !!s,
      costType, costTypeLabel: COST_TYPES.find((t) => t.code === costType)?.label ?? costType,
      manualEntry: manualEntryOf({ system_key: a.system_key, manual_entry: s?.manual_entry }), requiresProject: s ? s.requires_project : d.requiresProject,
      requiresAttachment: s ? s.requires_attachment : d.requiresAttachment, splittable: s ? s.splittable : d.splittable,
      maxAmount: s ? (s.max_amount == null ? null : Money.of(String(s.max_amount)).toFixed()) : null,
      systemKey: a.system_key, rev: s ? s.row_version : 0,
    };
  }

  async list(u: AuthUser) {
    this.assert(u, 'view');
    const [accounts, settings] = await Promise.all([this.gl.accounts(), this.repo.all()]);
    const byAccount = new Map(settings.map((s) => [s.account_id as string, s]));
    const names = new Map(accounts.map((a) => [a.id as string, a]));
    const rows = accounts.filter((a) => isExpenseItemAccount(a as never)).map((a) => this.view(a, byAccount.get(a.id) ?? null, names));
    return { costTypes: COST_TYPES, rows, cards: { total: rows.length, configured: rows.filter((r) => r.configured).length, manual: rows.filter((r) => r.manualEntry).length, locked: rows.filter((r) => !r.manualEntry).length } };
  }

  /** بيعمل صف خصائص لكل بند ناقصه بالقيم الافتراضية (مرة تانية = صفر جديد) */
  async sync(u: AuthUser) {
    this.assert(u, 'edit');
    return this.tx.run(async (em) => {
      const [accounts, settings] = await Promise.all([this.gl.accounts(em), this.repo.all(em)]);
      const have = new Set(settings.map((s) => s.account_id as string));
      let created = 0;
      for (const a of accounts) {
        if (!isExpenseItemAccount(a as never) || have.has(a.id)) continue;
        const d = itemDefaults(a as never);
        await this.repo.insert(em, { account_id: a.id, cost_type: d.costType, manual_entry: d.manualEntry, requires_project: d.requiresProject, requires_attachment: d.requiresAttachment, splittable: d.splittable, max_amount: null, updated_by: u.id });
        created += 1;
      }
      if (created) await this.gl.addEvent(em, 'gl-expense-items.synced', 'gl-expense-items', 'all', { created }, u.id);
      return { created };
    });
  }

  async update(u: AuthUser, accountId: string, dto: UpdateExpenseItemDto) {
    this.assert(u, 'edit');
    await this.tx.run(async (em) => {
      const a = await this.gl.account(accountId, em);
      if (!a || !isExpenseItemAccount(a as never)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'ده مش بند مصروف' });
      const s = await this.repo.one(accountId, em, true);
      if (!s) throw new ConflictException({ statusCode: 409, code: 'NOT_CONFIGURED', message: 'البند لسه ماتعملهوش خصائص — اعمل مزامنة الأول' });
      if (s.row_version !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'السجل اتعدّل من مستخدم تاني — حدّث الصفحة' });
      const set: J = {};
      if (dto.costType !== undefined) set.cost_type = dto.costType;
      if (dto.manualEntry !== undefined) {
        const guide = guideOf(a.system_key);
        if (manualEntryOf({ system_key: a.system_key, manual_entry: dto.manualEntry }) !== dto.manualEntry) throw guide?.locked ? bad(lockedMessage(a.name, guide), 'AUTO_FED') : bad(`«${a.name}» بند مفتوح دايمًا ومابيتقفلش من هنا`);
        set.manual_entry = dto.manualEntry;
      }
      if (dto.requiresProject !== undefined) set.requires_project = dto.requiresProject;
      if (dto.requiresAttachment !== undefined) set.requires_attachment = dto.requiresAttachment;
      if (dto.splittable !== undefined) set.splittable = dto.splittable;
      if (dto.maxAmount !== undefined) {
        if (dto.maxAmount !== null && Money.of(dto.maxAmount).round().cmp('0') <= 0) throw bad('الحد الأقصى لازم يكون أكبر من صفر');
        set.max_amount = dto.maxAmount === null ? null : Money.of(dto.maxAmount).round().toFixed();
      }
      if (!Object.keys(set).length) throw bad('مفيش حاجة تتعدّل');
      await this.repo.update(em, accountId, set, u.id);
      await this.gl.addEvent(em, 'gl-expense-item.updated', 'gl-expense-item', accountId, { accountId, code: a.code, ...set }, u.id);
    });
    const row = (await this.list(u)).rows.find((r) => r.accountId === accountId);
    return row;
  }
}
