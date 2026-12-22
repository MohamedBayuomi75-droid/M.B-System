import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { DuesService } from '../dues/dues.service';
import { balanceDiff } from '../supplier-payments/payment-rules';
import { PartyActiveService } from './party-active.service';
import { DeactivateDto, ReactivateDto } from './party-status.dto';
import { PartyStatusRepository, StatusRow, Tx } from './party-status.repository';
import { isKind, KIND_META, PartyKind, PROJECT_TERMINAL } from './party-status.rules';

const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });
const dto = (r: StatusRow) => ({ id: r.id, kind: r.kind, entityId: r.entity_id, reason: r.reason, deactivatedBy: r.deactivated_by, deactivatedAt: r.deactivated_at, reactivatedAt: r.reactivated_at, reactivateReason: r.reactivate_reason });

/**
 * إيقاف/أرشفة الأطراف بسبب إلزامي (13م.8ب) — بديل «الحذف»: مفيش حذف نهائي لسجل تاريخي.
 * الإيقاف بيتمنع لو فيه معاملات مفتوحة (رصيد مورد F-05، عقد ساري لعميل، مشروع شغال، رصيد مخزني، مستحقات شخص). إعادة التفعيل بسبب كمان.
 * كل عملية متدقّقة (audit_log) والتاريخ كله محفوظ في party_deactivations.
 */
@Injectable()
export class PartyStatusService {
  constructor(private readonly repo: PartyStatusRepository, private readonly tx: TransactionRunner, private readonly audit: AuditService, private readonly dues: DuesService, private readonly active: PartyActiveService) {}

  /** النوع غير المعروف: 403 لمن مالوش صلاحية عامة، 404 للمدير (الصلاحية قبل أي فحص تاني) */
  private kindOf(u: AuthUser, kind: string): PartyKind {
    if (!isKind(kind)) throw u.permissions.manageUsers ? new NotFoundException(err(404, 'UNKNOWN_KIND', 'نوع غير معروف')) : new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على الشاشة دي'));
    return kind;
  }
  private assert(u: AuthUser, kind: PartyKind, action: 'view' | 'delete') {
    const page = KIND_META[kind].page;
    if (!(u.permissions.manageUsers || hasPagePermission(u.permissions, page, action))) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على الشاشة دي'));
  }
  private async must(kind: PartyKind, id: string) {
    const e = await this.repo.entity(KIND_META[kind].collection, id);
    if (!e) throw new NotFoundException(err(404, 'NOT_FOUND', 'السجل غير موجود'));
    return e;
  }
  /** أسباب المنع (فاضية = ينفع الإيقاف) */
  async blockers(u: AuthUser, kind: PartyKind, id: string): Promise<string[]> {
    const e = await this.must(kind, id);
    const out: string[] = [];
    if (kind === 'supplier') {
      const d = await this.repo.supplierDocs(id);
      const bal = balanceDiff({ ...e.data, id } as never, d.invoices.map((x) => ({ ...x.data, id: x.id })) as never, d.payments.map((x) => ({ ...x.data, id: x.id })) as never).balance;
      if (!Money.of(bal).isZero()) out.push(`رصيد المورد مش صفر (${bal}) — سدّد أو سوّي الرصيد الأول`);
    } else if (kind === 'customer') {
      const n = await this.repo.openContracts(id);
      if (n > 0) out.push(`فيه ${n} عقد ساري للعميل — انهِ أو ألغِ العقود الأول`);
    } else if (kind === 'project') {
      const st = String(e.data.status ?? '').trim();
      if (!PROJECT_TERMINAL.includes(st)) out.push('المشروع لسه شغال — غيّر حالته لمكتمل أو متوقف أو ملغي الأول');
    } else if (kind === 'item') {
      const q = await this.repo.itemQty(id);
      if (!Money.of(q).isZero()) out.push(`للصنف رصيد مخزني (${Money.of(q).toFixed(5)}) — صفّره بصرف أو تسوية معتمدة الأول`);
    } else if (kind === 'location') {
      const use = await this.repo.locationOpen(id);
      if (use.items > 0) out.push(`المخزن لسه فيه رصيد لعدد ${use.items} صنف — انقله أو اصرفه الأول`);
      if (use.adjustments > 0) out.push(`فيه ${use.adjustments} تسوية لسه مفتوحة على المخزن — رحّلها أو الغيها`);
      if (use.counts > 0) out.push(`فيه ${use.counts} جرد مسودة على المخزن — ابعته أو الغيه`);
    } else {
      let rem = '0';
      try { rem = String((await this.dues.personAccount(u, kind, id)).remaining ?? '0'); }
      catch (x) { if (x instanceof ForbiddenException) out.push('محتاج صلاحية عرض المستحقات عشان نتأكد إن مفيش رصيد مفتوح'); else throw x; }
      if (!Money.of(rem).isZero()) out.push(`على الشخص رصيد مستحقات مفتوح (${rem}) — صفّيه الأول`);
    }
    return out;
  }
  async status(u: AuthUser, kind: string, id: string) {
    const k = this.kindOf(u, kind); this.assert(u, k, 'view'); await this.must(k, id);
    const a = await this.repo.active(k, id);
    return { kind: k, entityId: id, inactive: !!a, current: a ? dto(a) : null, history: (await this.repo.history(k, id)).map(dto), blockers: a ? [] : await this.blockers(u, k, id) };
  }
  async list(u: AuthUser, kind: string) {
    const k = this.kindOf(u, kind); this.assert(u, k, 'view');
    return (await this.repo.list(k)).filter((r) => !r.reactivated_at).map(dto);
  }
  async deactivate(u: AuthUser, kind: string, id: string, d: DeactivateDto, req: Request) {
    const k = this.kindOf(u, kind); this.assert(u, k, 'delete'); await this.must(k, id);
    const reason = d.reason.trim();
    if (reason.length < 3) throw new ConflictException(err(400, 'REASON_REQUIRED', 'السبب إلزامي'));
    const b = await this.blockers(u, k, id);
    if (b.length) throw new ConflictException({ ...err(409, 'OPEN_TRANSACTIONS', `ماينفعش الإيقاف: ${b.join(' · ')}`), blockers: b });
    await this.tx.run(async (em) => {
      if (await this.repo.active(k, id, em)) throw new ConflictException(err(409, 'ALREADY_INACTIVE', 'متوقف بالفعل'));
      await this.repo.insert(em, k, id, reason, u.id);
    });
    await this.audit.record({ action: 'party.deactivate', userId: u.id, username: u.username, entity: KIND_META[k].collection, entityId: id, details: { kind: k, reason }, req });
    return this.status(u, k, id);
  }
  async reactivate(u: AuthUser, kind: string, id: string, d: ReactivateDto, req: Request) {
    const k = this.kindOf(u, kind); this.assert(u, k, 'delete'); await this.must(k, id);
    const reason = d.reason.trim();
    await this.tx.run(async (em) => {
      const a = await this.repo.active(k, id, em);
      if (!a) throw new ConflictException(err(409, 'NOT_INACTIVE', 'مش متوقف'));
      await this.repo.reactivate(em, a.id, reason, u.id);
    });
    await this.audit.record({ action: 'party.reactivate', userId: u.id, username: u.username, entity: KIND_META[k].collection, entityId: id, details: { kind: k, reason }, req });
    return this.status(u, k, id);
  }
  /** للاستخدام من الخدمات التانية: ممنوع معاملة جديدة على طرف موقوف */
  async assertActive(kind: PartyKind, id: string, qr?: Tx) { return this.active.assertActive(kind, id, qr); }
}
