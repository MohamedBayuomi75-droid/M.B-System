import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { cairoTodayIso } from '../parties/parties.service';
import { TransactionRunner } from '../common/transaction';
import { ActivationRepository } from './activation.repository';
import type { J } from './gl-rules';
import { ActivationRecordDto, ActivationSwitchDto } from './gl.dto';
import { JournalsService } from './journals.service';
import { PostingService } from './posting.service';

const bad = (message: string, code = 'VALIDATION', extra: Record<string, unknown> = {}) => new BadRequestException({ statusCode: 400, code, message, ...extra });
const forbidden = (message = '🔒 ماعندكش صلاحية') => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message });

/** أنواع مستندات الاعتماد اللي المحاسبة محتاجاها (فصل المهام إلزامي فيها) */
export const GL_APPROVAL_TYPES = [{ code: 'gl-journal', label: 'قيد يومية' }, { code: 'gl-posting-batch', label: 'دفعة ترحيل' }, { code: 'gl-opening', label: 'الأرصدة الافتتاحية' }];
export const RECORD_KINDS = [
  { code: 'rehearsal', label: 'بروفة على نسخة من البيانات الحقيقية' },
  { code: 'professional', label: 'موافقة مهنية (ضريبية وقانونية)' },
  { code: 'cfo-signoff', label: 'توقيع المدير المالي الكتابي' },
];
const KIND_LABEL: Record<string, string> = { ...Object.fromEntries(RECORD_KINDS.map((k) => [k.code, k.label])), activated: 'تفعيل', deactivated: 'رجوع لوضع الظل' };
type Gate = { code: string; label: string; ok: boolean; detail: string };

/**
 * بوابة التفعيل (10.8، DEC-0148 د-1 ود-14): فحوصات الجاهزية بتتحسب وقت الطلب من البيانات نفسها، وسجل للبروفة والموافقة المهنية
 * وتوقيع المدير المالي، ومفتاح التفعيل للأدمن بس (بعد ما كل الفحوصات تعدّي، وبسبب). الرجوع للظل للأدمن بسبب.
 * التفعيل بيشيل علامة «وضع ظل» من التقارير بس: **مفيش ترحيل آلي حي** — الترحيل لسه بدفعات معتمدة.
 */
@Injectable()
export class ActivationService {
  constructor(private readonly repo: ActivationRepository, private readonly tx: TransactionRunner, private readonly journals: JournalsService, private readonly posting: PostingService) {}
  private assert(u: AuthUser, page: string, action: 'view' | 'edit') { if (!hasPagePermission(u.permissions, page, action)) throw forbidden(); }

  /** الحالة الخفيفة (للعنوان في الشاشة) */
  async mode(u: AuthUser) {
    this.assert(u, 'gl.accounts', 'view');
    const s = await this.repo.state();
    return { mode: s.mode, shadow: s.mode !== 'active', changedBy: await this.repo.userName(s.changed_by), changedAt: s.changed_at };
  }

  /** الفحوصات: كل واحد بنتيجته وتفصيله */
  async gates(u: AuthUser): Promise<Gate[]> {
    // التاريخ: النهارده، أو تاريخ الافتتاحي لو لسه ماجاش (البروفة قبل أول السنة)
    const opening = await this.repo.postedOpening();
    const lastPosted = await this.repo.lastPostedDate();
    const base = opening && opening.as_of > cairoTodayIso() ? opening.as_of : cairoTodayIso();
    const today = lastPosted && lastPosted > base ? lastPosted : base;
    const [accounts, tpl, setup, tb, rc, pend, log] = await Promise.all([
      this.repo.accountCount(), this.posting.templates(u), this.repo.approvalSetup(GL_APPROVAL_TYPES.map((t) => t.code)),
      this.journals.trialBalance(u, { to: today }), this.posting.reconciliation(u, { asOf: today }), this.repo.pendingAll(), this.repo.log(),
    ]);
    const tplBad = tpl.rows.filter((t) => !t.approved || t.missingKeys.length);
    const setupBad = GL_APPROVAL_TYPES.filter((t) => { const s = setup.find((x) => x.code === t.code); return !s || !s.active || !s.has_workflow; });
    const pendParts = [pend.journals ? `${pend.journals} قيد` : '', pend.batches ? `${pend.batches} دفعة ترحيل` : '', pend.openings ? 'أرصدة افتتاحية' : ''].filter(Boolean);
    const last = (kind: string) => [...log].reverse().find((l) => l.kind === kind);
    const rehearsal = last('rehearsal'), professional = last('professional'), cfo = last('cfo-signoff');
    const cfoOk = !!cfo && cfo.by_role === 'financeManager' && !!rehearsal && new Date(cfo.at) >= new Date(rehearsal.at);
    const when = (l: J | undefined) => (l ? `${l.reference} — ${l.by_name}، ${new Date(l.at).toISOString().slice(0, 10)}` : '');
    return [
      { code: 'COA', label: 'دليل الحسابات متحمّل', ok: accounts > 0, detail: accounts ? `${accounts} حساب` : 'الدليل فاضي' },
      { code: 'TEMPLATES', label: 'قوالب الترحيل معتمدة (النسخة الحالية) وحساباتها موجودة', ok: !tplBad.length, detail: tplBad.length ? `مش معتمد / ناقص: ${tplBad.map((t) => t.label).join('، ')}` : `${tpl.rows.length} قالب معتمد` },
      { code: 'APPROVALS', label: 'أنواع مستندات الاعتماد ومساراتها متعرّفة', ok: !setupBad.length, detail: setupBad.length ? `ناقص: ${setupBad.map((t) => `${t.label} (${t.code})`).join('، ')}` : 'القيود، ودفعات الترحيل، والأرصدة الافتتاحية' },
      { code: 'OPENING', label: 'الأرصدة الافتتاحية معتمدة ومترحّلة', ok: !!opening, detail: opening ? `بتاريخ ${opening.as_of}${opening.number ? ` (${opening.number})` : ''}` : 'لسه ماترحّلتش' },
      { code: 'TRIAL_BALANCE', label: 'ميزان المراجعة متوازن', ok: !!tb.balanced, detail: tb.balanced ? `لحد ${today}` : `مش متوازن لحد ${today}` },
      { code: 'RECON', label: 'الحسابات الفرعية مطابقة للأستاذ (من غير فروق مش مفسّرة)', ok: !!rc.reconciled, detail: rc.reconciled ? `متطابق في ${today}` : `فروق مش مفسّرة: ${rc.suppliers.summary.unexplainedCount} مورد، و${rc.people.summary.unexplainedCount} شخص / معدة` },
      { code: 'PENDING', label: 'مفيش مستندات في الاعتماد أو مستنية ترحيل', ok: !pendParts.length, detail: pendParts.length ? pendParts.join('، ') : 'مفيش' },
      { code: 'REHEARSAL', label: 'البروفة على نسخة من البيانات الحقيقية متسجّلة', ok: !!rehearsal, detail: when(rehearsal) || 'لسه' },
      { code: 'PROFESSIONAL', label: 'الموافقة المهنية (الضريبية والقانونية) متسجّلة', ok: !!professional, detail: when(professional) || 'لسه' },
      { code: 'CFO_SIGNOFF', label: 'توقيع المدير المالي الكتابي (بعد آخر بروفة)', ok: cfoOk, detail: cfo ? (cfoOk ? when(cfo) : `${when(cfo)} — لازم يكون من مدير مالي وبعد آخر بروفة`) : 'لسه' },
    ];
  }

  async status(u: AuthUser) {
    this.assert(u, 'gl.activation', 'view');
    const [s, gates, log] = await Promise.all([this.repo.state(), this.gates(u), this.repo.log()]);
    return {
      mode: s.mode, shadow: s.mode !== 'active', modeLabel: s.mode === 'active' ? 'مفعّلة' : 'وضع ظل', changedBy: await this.repo.userName(s.changed_by), changedAt: s.changed_at, rev: s.row_version,
      gates, ready: gates.every((g) => g.ok), recordKinds: RECORD_KINDS, canActivate: u.role === 'admin', canSign: u.role === 'financeManager',
      log: log.map((l) => ({ id: l.id, at: l.at, kind: l.kind, kindLabel: KIND_LABEL[l.kind] || l.kind, reference: l.reference, notes: l.notes || '', by: l.by_name, gates: l.gates })),
    };
  }

  /** تسجيل البروفة / الموافقة المهنية (المدير المالي)، والتوقيع الكتابي (المدير المالي بنفسه بس) */
  async record(u: AuthUser, dto: ActivationRecordDto) {
    this.assert(u, 'gl.activation', 'edit');
    if (dto.kind === 'cfo-signoff' && u.role !== 'financeManager') throw forbidden('التوقيع الكتابي للمدير المالي بنفسه بس');
    const reference = (dto.reference || '').trim();
    if (!reference) throw bad('اكتب مرجع المستند (رقم المحضر / الخطاب / التقرير الموقّع)');
    if (dto.kind === 'cfo-signoff') {
      const log = await this.repo.log();
      if (!log.some((l) => l.kind === 'rehearsal')) throw bad('سجّل البروفة الأول — التوقيع بيبقى على نتيجتها', 'NO_REHEARSAL');
    }
    await this.tx.run((em) => this.repo.addLog(em, { by: u.id, kind: dto.kind, reference, notes: (dto.notes || '').trim() || null, gates: null }));
    return this.status(u);
  }

  /** مفتاح التفعيل (الأدمن): كل الفحوصات لازم تعدّي، وبسبب؛ واللقطة بتتسجّل */
  async activate(u: AuthUser, dto: ActivationSwitchDto) { return this.switch(u, dto, 'active'); }
  /** الرجوع لوضع الظل (الأدمن) بسبب */
  async deactivate(u: AuthUser, dto: ActivationSwitchDto) { return this.switch(u, dto, 'shadow'); }
  private async switch(u: AuthUser, dto: ActivationSwitchDto, to: 'active' | 'shadow') {
    if (u.role !== 'admin') throw forbidden('مفتاح التفعيل لمدير النظام بس');
    const reason = (dto.reason || '').trim();
    if (!reason) throw bad(to === 'active' ? 'اكتب سبب / مرجع التفعيل' : 'اكتب سبب الرجوع لوضع الظل');
    const gates = await this.gates(u);
    if (to === 'active') {
      const failed = gates.filter((g) => !g.ok);
      if (failed.length) throw bad(`مايتفعّلش — فيه فحوصات ماعدّتش: ${failed.map((g) => g.label).join('؛ ')}`, 'GATE', { failed: failed.map((g) => g.code) });
    }
    await this.tx.run(async (em) => {
      const s = await this.repo.state(em, true);
      if (s.row_version !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الحالة اتغيّرت من مستخدم تاني — حدّث الصفحة' });
      if (s.mode === to) throw bad(to === 'active' ? 'المحاسبة مفعّلة بالفعل' : 'المحاسبة في وضع الظل بالفعل', 'SAME');
      await this.repo.setMode(em, to, u.id);
      await this.repo.addLog(em, { by: u.id, kind: to === 'active' ? 'activated' : 'deactivated', reference: reason, notes: null, gates: gates.map((g) => ({ code: g.code, ok: g.ok, detail: g.detail })) });
    });
    return this.status(u);
  }
}
