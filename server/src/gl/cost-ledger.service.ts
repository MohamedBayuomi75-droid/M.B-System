import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { CostLedgerRepository } from './cost-ledger.repository';
import { COST_CENTER_KINDS } from './gl-rules';
import { CostLedgerLinesQuery, CostLedgerQuery } from './gl.dto';

const SOURCE_LABELS: Record<string, string> = { 'expense-item': 'مصروف عام ببند', 'expense-prepaid': 'إهلاك مدفوع مقدماً', manual: 'قيد يدوي', 'asset-depreciation': 'إهلاك الأصول الشهري', 'asset-disposal': 'بيع / استبعاد أصل', 'guarantee-event': 'خطابات الضمان' };
const KIND_LABELS: Record<string, string> = { ...Object.fromEntries(COST_CENTER_KINDS.map((k) => [k.code, k.label])), none: 'بدون مركز تكلفة' };
const m = (v: unknown) => Money.of(String(v ?? '0')).toFixed();

/**
 * تقرير التكاليف من الأستاذ (مرحلة و): كروت 511–515 من القيود المرحّلة بس، وتسوية الفرع 51 (مجموع الفروع = مجموع المراكز = مجموع المصادر)،
 * واستثناءات (بدون مركز تكلفة، مركز مش مشروع = غير موزَّع)، والمصروفات الملتزم بيها ولسه ماترحّلتش بتظهر لوحدها ومش داخلة في الأرقام (من غير عدّ مزدوج).
 */
@Injectable()
export class CostLedgerService {
  constructor(private readonly repo: CostLedgerRepository) {}
  private assert(u: AuthUser) {
    if (!hasPagePermission(u.permissions, 'gl.reports', 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }

  async summary(u: AuthUser, q: CostLedgerQuery) {
    this.assert(u);
    const [fam, acc, kinds, sources, pend] = await Promise.all([this.repo.families(), this.repo.byAccount(q.from, q.to), this.repo.byCenterKind(q.from, q.to), this.repo.bySource(q.from, q.to), this.repo.pendingCommitments(q.from, q.to)]);
    const sum = (rows: { net?: unknown }[]) => rows.reduce((a, r) => a.plus(String(r.net)), Money.zero());
    const cards = fam.map((f) => {
      const rows = acc.filter((a) => (a.code as string).startsWith(f.code));
      const pending = pend.filter((p) => p.family === f.code);
      return {
        code: f.code, name: f.name, net: sum(rows).toFixed(), lines: rows.reduce((n, r) => n + r.lines, 0),
        accounts: rows.map((r) => ({ code: r.code, name: r.name, net: m(r.net), lines: r.lines, journals: r.journals })),
        pendingCount: pending.reduce((n, p) => n + p.n, 0), pendingSum: pending.reduce((a, p) => a.plus(p.sum), Money.zero()).toFixed(),
      };
    });
    const ledger = sum(acc);
    const famTotal = cards.reduce((a, c) => a.plus(c.net), Money.zero());
    const centers = kinds.map((k) => ({ kind: k.kind, label: KIND_LABELS[k.kind] ?? k.kind, net: m(k.net), lines: k.lines }));
    const srcTotal = sum(sources);
    const centerTotal = sum(kinds);
    const nz = (k: string) => centers.find((c) => c.kind === k);
    const unallocated = centers.filter((c) => c.kind !== 'project' && c.kind !== 'none');
    return {
      from: q.from ?? null, to: q.to ?? null,
      total: ledger.toFixed(), cards,
      reconciliation: {
        ledger: ledger.toFixed(), byFamilies: famTotal.toFixed(), byCenters: centerTotal.toFixed(), bySources: srcTotal.toFixed(),
        balanced: famTotal.eq(ledger) && centerTotal.eq(ledger) && srcTotal.eq(ledger),
        differences: { families: ledger.minus(famTotal).toFixed(), centers: ledger.minus(centerTotal).toFixed(), sources: ledger.minus(srcTotal).toFixed() },
      },
      centers, sources: sources.map((s) => ({ source: s.source, label: SOURCE_LABELS[s.source] ?? s.source, net: m(s.net), lines: s.lines, journals: s.journals })),
      exceptions: {
        noCenter: { lines: nz('none')?.lines ?? 0, net: nz('none')?.net ?? '0.000000' },
        unallocated: { lines: unallocated.reduce((n, c) => n + c.lines, 0), net: unallocated.reduce((a, c) => a.plus(c.net), Money.zero()).toFixed() },
      },
      commitments: { count: pend.reduce((n, p) => n + p.n, 0), sum: pend.reduce((a, p) => a.plus(p.sum), Money.zero()).toFixed(), note: 'مصروفات معتمدة أو بانتظار الاعتماد ولسه ماترحّلتش — مش داخلة في أرقام الأستاذ' },
    };
  }

  async lines(u: AuthUser, q: CostLedgerLinesQuery) {
    this.assert(u);
    const limit = q.limit ?? 50, offset = q.offset ?? 0;
    const r = await this.repo.lines({ from: q.from, to: q.to, family: q.family, exception: q.exception, offset, limit });
    return {
      total: r.total, offset, limit,
      rows: r.rows.map((x) => ({
        journalId: x.journal_id, journalNumber: x.number, date: x.date, sourceType: x.source_type ?? 'manual', sourceLabel: SOURCE_LABELS[x.source_type ?? 'manual'] ?? x.source_type, sourceId: x.source_id ?? null, docCode: x.doc_code ?? null,
        accountCode: x.account_code, accountName: x.account_name, costCenter: x.cc_code ? `${x.cc_code} — ${x.cc_name}` : null, costCenterKind: x.cc_kind ?? 'none', debit: m(x.debit), credit: m(x.credit), net: m(x.net), description: x.description,
      })),
    };
  }
}
