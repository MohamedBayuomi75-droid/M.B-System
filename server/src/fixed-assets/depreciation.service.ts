import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { dmy } from '../common/date-only';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { AutoPostingService } from '../gl/auto-posting.service';
import { NumberingService } from '../numbering/numbering.service';
import { cairoTodayIso } from '../parties/parties.service';
import { assertDecider, bad, can, conflict, depOf, forbid, notFound, reasonOf, scoped } from './fixed-assets.common';
import type { AssetActionDto, DepreciationRunDto } from './fixed-assets.dto';
import { AssetRow, FixedAssetsRepository, RunRow, Tx } from './fixed-assets.repository';
import { ACTIVE, APPROVED, CANCELLED, depreciable, installments, lastDay, monthlyOf, monthOf, PENDING, REJECTED, remainingOf, SIDE_ACCOUNT, sideOf } from './fixed-assets-rules';

const DOC_TYPE = 'depreciation-run';

/** تشغيل إهلاك الشهر: قسط ثابت، والشهر لنفس الأصل مرة واحدة، والاعتماد بيرحّل القيد */
@Injectable()
export class DepreciationService {
  constructor(private readonly repo: FixedAssetsRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly auto: AutoPostingService) {}

  private async plan(month: string, em?: Tx) {
    const [assets, live, disposals, opening] = [await this.repo.assets(em), await this.repo.liveMonths(em), await this.repo.disposalDates(em), await this.repo.openingDate(em)];
    if (opening && month < monthOf(opening)) throw bad(`شهر ${month} قبل الأرصدة الافتتاحية (${dmy(opening)}) — إهلاكه داخل في مجمع الإهلاك الافتتاحي`, 'BEFORE_OPENING');
    const rows: { a: AssetRow; parts: { month: string; amount: Money }[] }[] = [];
    for (const a of assets) {
      if (a.status !== ACTIVE) continue;
      const out = disposals.get(a.id);
      // شهر الخروج نفسه مالوش قسط
      const parts = installments(depOf(a), live.get(a.id) ?? new Map(), month, opening ? monthOf(opening) : null).filter((p) => !out || p.month < monthOf(out));
      if (parts.length) rows.push({ a, parts });
    }
    return { rows: rows.sort((x, y) => x.a.code.localeCompare(y.a.code)), assets, live };
  }

  async preview(u: AuthUser, month: string) {
    const { rows, assets, live } = await this.plan(month);
    const mine = rows.filter((r) => scoped(u, r.a.project_id));
    const done = assets.filter((a) => scoped(u, a.project_id) && live.get(a.id)?.has(month)).length;
    const view = mine.map(({ a, parts }) => {
      const amount = Money.sum(parts.map((p) => p.amount)), before = Money.of(a.opening_accumulated).plus(a.depreciated).plus(a.dep_pending), side = sideOf(a.cc_kind);
      return { assetId: a.id, code: a.code, name: a.name, category: a.category, costCenter: a.cc_name, account: SIDE_ACCOUNT[side], monthly: monthlyOf(depOf(a)).toFixed(), months: parts.map((p) => p.month), amount: amount.toFixed(),
        accumulated: before.toFixed(), accumulatedAfter: before.plus(amount).toFixed(), nbvAfter: Money.of(a.cost).minus(before).minus(amount).toFixed(), final: remainingOf(depOf(a), Money.of(a.depreciated).plus(a.dep_pending).plus(amount)).isZero() };
    });
    const late = view.filter((r) => r.months.some((m) => m < month)).length;
    return { month, date: lastDay(month), ended: lastDay(month) < cairoTodayIso(), rows: view, total: Money.sum(view.map((r) => r.amount)).toFixed(), late, alreadyRun: done,
      active: assets.filter((a) => a.status === ACTIVE && depreciable(depOf(a)) && scoped(u, a.project_id)).length, can: { run: can(u, 'add') && !u.projectScope } };
  }

  private view(u: AuthUser, r: RunRow, names: Map<string, string>) {
    const decide = r.status === PENDING && r.created_by !== u.id;
    return { id: r.id, code: r.code, month: r.month, date: r.run_date, total: r.total, assets: r.assets, notes: r.notes, status: r.status, rev: r.rev, journal: r.journal, rejectReason: r.reject_reason, cancelReason: r.cancel_reason,
      createdBy: names.get(r.created_by) ?? '', approvedBy: names.get(r.approved_by ?? '') ?? '',
      can: { approve: decide && !!u.docActions?.approve, reject: decide && !!u.docActions?.reject, cancel: can(u, 'edit') && (r.status === PENDING || (r.status === APPROVED && !!u.docActions?.cancel)) } };
  }
  async runs(u: AuthUser) {
    if (u.role !== 'admin' && u.projectScope) return { rows: [] };
    const rows = await this.repo.runs(), names = await this.repo.userNames(rows.flatMap((r) => [r.created_by, r.approved_by]));
    return { rows: rows.map((r) => this.view(u, r, names)) };
  }
  async run(u: AuthUser, id: string) {
    const r = await this.repo.run(id);
    if (!r || (u.role !== 'admin' && u.projectScope)) throw notFound('تشغيل الإهلاك غير موجود');
    const names = await this.repo.userNames([r.created_by, r.approved_by]);
    return { ...this.view(u, r, names), lines: (await this.repo.lines(id)).map((l) => ({ assetCode: l.asset_code, assetName: l.asset_name, month: l.month, amount: l.amount, costCenter: l.cc_name, account: SIDE_ACCOUNT[l.side] })) };
  }

  async create(u: AuthUser, dto: DepreciationRunDto) {
    if (u.role !== 'admin' && u.projectScope) throw forbid('تشغيل الإهلاك بيشمل كل الأصول — نطاقك مشاريع معيّنة');
    const id = await this.tx.run(async (em) => {
      await this.repo.lock(em);
      const { rows } = await this.plan(dto.month, em);
      if (!rows.length) throw conflict('إهلاك الشهر ده اتشغّل لكل الأصول، أو مفيش أصول ليها قسط فيه', 'NOTHING_TO_DEPRECIATE');
      const lines = rows.flatMap(({ a, parts }) => parts.map((p) => ({ asset_id: a.id, month: p.month, amount: p.amount.toFixed(), category: a.category, side: sideOf(a.cc_kind), cost_center_id: a.cost_center_id, project_id: a.project_id })));
      const total = Money.sum(lines.map((l) => l.amount));
      if (dto.expectedTotal && !total.eq(dto.expectedTotal)) throw conflict(`مجموع الإهلاك بقى ${total.toFixed(2)} — راجع المعاينة تاني`, 'PREVIEW_CHANGED');
      const date = lastDay(dto.month), id = await this.repo.newId(em), y = dto.month.slice(0, 4);
      await this.auto.assertPeriodOpen(em, 'asset-depreciation', date);
      const code = `DP-${y}-${String(await this.numbering.issue(em, `depreciation-run:${y}`, DOC_TYPE, id, u.id)).padStart(5, '0')}`;
      await this.repo.insert(em, 'depreciation_runs', { id, code, month: dto.month, run_date: date, total: total.toFixed(), notes: dto.notes?.trim() || null, created_by: u.id });
      await this.repo.addLines(em, id, lines);
      await this.repo.addEvent(em, 'depreciation-run.created', id, { id, code, month: dto.month, total: total.toFixed(), assets: rows.length }, u.id);
      return id;
    });
    return this.run(u, id);
  }
  async approve(u: AuthUser, id: string, dto: AssetActionDto) {
    await this.tx.run(async (em) => {
      await this.repo.lock(em);
      const r = await this.must(id, em);
      assertDecider(u, r, dto.rev, 'يعتمد');
      await this.repo.update(em, 'depreciation_runs', id, { status: APPROVED, approved_by: u.id, approved_at: new Date().toISOString() });
      await this.repo.addEvent(em, 'depreciation-run.approved', id, { id, code: r.code, by: u.id }, u.id);
      await this.auto.post(em, 'asset-depreciation', id, u);
    });
    return this.run(u, id);
  }
  async reject(u: AuthUser, id: string, dto: AssetActionDto) {
    const reason = reasonOf(dto.reason, 'سبب الرفض');
    await this.tx.run(async (em) => {
      await this.repo.lock(em);
      const r = await this.must(id, em);
      assertDecider(u, r, dto.rev, 'يرفض');
      await this.close(em, r, u, REJECTED, { reject_reason: reason }, reason);
    });
    return this.run(u, id);
  }
  async cancel(u: AuthUser, id: string, dto: AssetActionDto) {
    const reason = reasonOf(dto.reason, 'سبب الإلغاء');
    await this.tx.run(async (em) => {
      await this.repo.lock(em);
      const r = await this.must(id, em);
      if (r.status !== PENDING && r.status !== APPROVED) throw bad('التشغيل مقفول قبل كده', 'NOT_LIVE');
      if (r.rev !== dto.rev) throw conflict();
      if (r.status === APPROVED && !u.docActions?.cancel) throw forbid('إلغاء إهلاك معتمد محتاج صلاحية «إلغاء»');
      const later = await this.repo.laterMoves(id, em);
      if (later) throw conflict(`الأصل ${later} له إهلاك أحدث أو عليه بيع/استبعاد — الغِ الأحدث الأول`, 'HAS_LATER');
      await this.close(em, r, u, CANCELLED, { cancel_reason: reason }, reason);
      await this.auto.reverse(em, 'asset-depreciation', id, u, reason);
    });
    return this.run(u, id);
  }
  private async close(em: Tx, r: RunRow, u: AuthUser, status: string, set: Record<string, unknown>, reason: string) {
    await this.repo.update(em, 'depreciation_runs', r.id, { status, ...set });
    await this.repo.retireLines(em, r.id);
    await this.numbering.cancel(em, DOC_TYPE, r.id, u.id, reason);
    await this.repo.addEvent(em, status === REJECTED ? 'depreciation-run.rejected' : 'depreciation-run.cancelled', r.id, { id: r.id, code: r.code, reason }, u.id);
  }
  private async must(id: string, em: Tx) { const r = await this.repo.run(id, em); if (!r) throw notFound('تشغيل الإهلاك غير موجود'); return r; }
}
