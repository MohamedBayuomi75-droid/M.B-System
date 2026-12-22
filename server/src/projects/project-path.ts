import { canonicalStatus, current, normalizeProjectStatus, J, stepStatus, Stage, TERMINAL, WfCtx, workflowOf } from './project-rules';
import { dueFrom, stepHint } from './step-defaults';

/**
 * مسار المشروع التفاعلي (project-workflow.js القديم): الخطوات والمناقصة (قبول/رفض) — دوال صرفة بتعدّل المشروع في مكانه
 * زي القديم (pwStart/pwComplete/pwSkip/pwSkipStage/pwAccept/pwReject/pwReopen/pwSetStepData). مفيش كتابة هنا: الخدمة
 * هي اللي بتحفظ عن طريق DataService.sync بنفس قواعد الصلاحيات و rev.
 */
export type PathAction = 'start' | 'complete' | 'advance' | 'skip' | 'skipStage' | 'accept' | 'reject' | 'reopen' | 'data' | 'approve' | 'returnDoc' | 'comment' | 'deleteComment' | 'restoreComment';
export interface PathInput { action: PathAction; stepKey?: string; stageKey?: string; reason?: string; note?: string; date?: string; data?: J; commentId?: string }
export type PathResult = { ok: true } | { ok: false; code: string; msg: string; extra?: J };
const s0 = (v: unknown) => String(v ?? '');
const ok = (): PathResult => ({ ok: true });
const bad = (code: string, msg: string, extra?: J): PathResult => ({ ok: false, code, msg, extra });
type C = WfCtx;

const flat = (wf: Stage[]) => wf.flatMap((stage) => stage.steps.map((step) => ({ stage, step })));
const find = (wf: Stage[], key: string | undefined) => flat(wf).find((x) => x.step.key === key);
const metaFor = (p: J, k: string): J => { p.stepMeta = p.stepMeta || {}; return (p.stepMeta[k] = p.stepMeta[k] || {}); };

function ensure(p: J, c: C) {
  if (!p.stepMeta || typeof p.stepMeta !== 'object' || Array.isArray(p.stepMeta)) p.stepMeta = {};
  if (!Array.isArray(p.completedSteps)) p.completedSteps = [];
  if (!Array.isArray(p.pathHistory)) p.pathHistory = [];
  // تثبيت نسخة المسار على المشروع (pwFreezeWorkflow) عشان تعديل الإعدادات بعد كده مايبوّظش مسار شغّال
  if (!p.workflowSnapshot || !Array.isArray(p.workflowSnapshot.stages)) p.workflowSnapshot = { stages: workflowOf(p, c), frozenAt: c.nowIso };
  const cur = current(p, c);
  p.stageKey = cur.stageKey; p.stepKey = cur.stepKey;
}
function log(p: J, c: C, action: string, stepKey: string, extra: J = {}) {
  const f = find(workflowOf(p, c), stepKey);
  p.pathHistory.push({ id: c.uid(), at: c.nowIso, user: c.userName, action, stageKey: f ? f.stage.key : '', stepKey, label: f ? `${f.stage.label} · ${f.step.label}` : '', ...extra });
  if (p.pathHistory.length > 500) p.pathHistory = p.pathHistory.slice(-500);
}
function setPosition(p: J, c: C, stageKey: string, stepKey: string) {
  p.stageKey = stageKey; p.stepKey = stepKey;
  const m = metaFor(p, stepKey);
  if (!m.status || m.status === 'pending') m.status = 'in_progress';
  if (!m.startDate) m.startDate = c.today;
  if (!m.dueDate) m.dueDate = autoDue(p, c, stepKey, m.startDate);
  if (!m.responsible) m.responsible = c.stepSettings?.[stepKey]?.responsible || '';
  m.updatedAt = c.nowIso;
}
function autoDue(p: J, c: C, k: string, start: string): string {
  const f = find(workflowOf(p, c), k);
  return f ? dueFrom(start, stepHint(f.step, c.stepSettings).dueDays) : '';
}
const settled = (p: J, k: string, c: C) => { const x = stepStatus(p, k, c); return x === 'done' || x === 'skipped'; };

/** pwSyncStatus: يزامن نص المرحلة (status) مع الموضع، ويتعامل مع مرفوض/متوقف/مكتمل */
function syncStatus(p: J, c: C) {
  const cur = current(p, c);
  if (p.tenderStance === 'rejected') { if (p.status !== 'ملغي') { p.statusBeforeReject = cur.stage.label; p.status = 'ملغي'; } return; }
  if (p.status === 'ملغي' && p.statusBeforeReject) { p.status = p.statusBeforeReject; p.statusBeforeReject = ''; }
  // الإيقاف والإلغاء اليدوي قرار من المستخدم: إجراءات المسار ما تغيّروش (الإلغاء بالرفض بس هو اللي بيترجع فوق)
  if (normalizeProjectStatus(p, c) === 'متوقف' || p.status === 'ملغي') return;
  const last = cur.wf[cur.wf.length - 1], lastStep = last.steps[last.steps.length - 1];
  const finished = last.steps.every((sp) => { const x = stepStatus(p, sp.key, c); return x === 'done' || x === 'skipped' || (sp.optional && x === 'pending'); }) && stepStatus(p, lastStep.key, c) === 'done';
  p.status = finished ? 'مكتمل' : cur.stage.label;
}

function canComplete(p: J, k: string, c: C): PathResult {
  const f = find(workflowOf(p, c), k);
  if (!f) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
  const missing: string[] = [];
  // المرفقات بتتحفظ في ملفات الخطوة (stepFiles) لو موجودة
  // مفيش خطوة تتقفل «مكتملة» من غير مستند (التخطي بسبب مش إتمام)
  if (!((p.stepFiles || {})[k] || []).length && !(c.attached || []).includes(k)) missing.push(`مستند: ${stepHint(f.step).docName}`);
  if (f.step.needsReason && !String(metaFor(p, k).notes || '').trim() && !liveComments(metaFor(p, k)).length) missing.push('ملاحظة');
  if (f.step.stance && p.tenderStance !== 'accepted') missing.push('قبول العرض (موقف المشروع)');
  return missing.length ? bad('MISSING_REQUIREMENTS', 'مطلوب قبل الإتمام: ' + missing.join('، '), { missing }) : ok();
}
/** شرط الدخول لمرحلة: رفض العرض يقفل اللي بعد المناقصة، والمراحل الإلزامية اللي قبلها لازم تخلص أو تتخطى بسبب */
export function canEnterStage(p: J, stageKey: string, c: C): PathResult {
  const wf = workflowOf(p, c);
  const idx = wf.findIndex((x) => x.key === stageKey);
  if (idx < 0) return bad('UNKNOWN_STAGE', 'مرحلة غير موجودة');
  if (p.tenderStance === 'rejected' && idx > wf.findIndex((x) => x.exclusive)) return bad('TENDER_REJECTED', 'تم رفض العرض/المناقصة — أعد فتح موقف المشروع أولاً');
  for (let i = 0; i < idx; i++) {
    const st = wf[i];
    if (st.gate === 'none') continue;
    const pend = st.steps.filter((sp) => !sp.optional && !settled(p, sp.key, c));
    if (pend.length) return bad('STAGE_GATE', `لازم تكمل أو تتخطى (بسبب) خطوات «${st.label}» الإلزامية: ${pend.map((x) => x.label).join('، ')}`, { pending: pend.map((x) => x.key) });
  }
  return ok();
}

function complete(p: J, c: C, k: string, opts: { date?: string; notes?: string; advance?: boolean } = {}): PathResult {
  const wf = workflowOf(p, c);
  const f = find(wf, k);
  if (!f) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
  const gate = canEnterStage(p, f.stage.key, c); if (!gate.ok) return gate;
  const can = canComplete(p, k, c); if (!can.ok) return can;
  const m = metaFor(p, k);
  if (!c.canApprove) {
    if (m.status === 'review') return bad('ALREADY_SUBMITTED', 'الخطوة مستنية اعتماد المدير');
    m.status = 'review'; m.pendingSkip = false; m.skipReason = ''; m.submittedBy = c.userName; m.returnReason = ''; m.updatedAt = c.nowIso;
    if (opts.notes != null) m.notes = opts.notes;
    log(p, c, 'رفع للاعتماد', k);
    return ok();
  }
  m.status = 'done'; m.returnReason = ''; m.skipReason = ''; if (!m.startDate) m.startDate = c.today;
  m.endDate = opts.date || m.endDate || c.today; m.completedAt = c.nowIso; m.completedBy = c.userName; m.updatedAt = c.nowIso;
  if (opts.notes != null) m.notes = opts.notes;
  if (!p.completedSteps.includes(k)) p.completedSteps.push(k);
  log(p, c, 'إتمام خطوة', k, { note: m.notes || '' });
  const cur = current(p, c);
  if (cur.stepKey === k && opts.advance !== false) {
    moveOn(p, c, wf, k, cur.stageKey);
  }
  syncStatus(p, c);
  return ok();
}
function moveOn(p: J, c: C, wf: Stage[], k: string, stageKey: string) {
  const fl = flat(wf), i = fl.findIndex((x) => x.step.key === k);
  const nxt = fl.slice(i + 1).find((x) => !settled(p, x.step.key, c));
  if (nxt && (nxt.stage.key === stageKey || canEnterStage(p, nxt.stage.key, c).ok)) return setPosition(p, c, nxt.stage.key, nxt.step.key);
  const back = fl.find((x) => !x.step.optional && !settled(p, x.step.key, c));
  if (back && canEnterStage(p, back.stage.key, c).ok) setPosition(p, c, back.stage.key, back.step.key);
}
function skip(p: J, c: C, k: string, reason: string): PathResult {
  reason = String(reason || '').trim();
  if (!reason) return bad('REASON_REQUIRED', 'سبب التخطي مطلوب');
  const wf = workflowOf(p, c);
  const f = find(wf, k);
  if (!f) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
  if (f.step.stance) return bad('STANCE_STEP', 'موقف المشروع يتحدد بقبول أو رفض — مش بالتخطي');
  const m = metaFor(p, k);
  if (!c.canApprove) {
    if (m.status === 'review') return bad('ALREADY_SUBMITTED', 'الخطوة مستنية اعتماد المدير');
    m.status = 'review'; m.pendingSkip = true; m.skipReason = reason; m.submittedBy = c.userName; m.returnReason = ''; m.updatedAt = c.nowIso;
    log(p, c, 'رفع تخطي للاعتماد', k, { note: reason });
    return ok();
  }
  m.pendingSkip = false;
  m.status = 'skipped'; m.skipReason = reason; m.skippedAt = c.today; m.updatedAt = c.nowIso;
  p.completedSteps = p.completedSteps.filter((x: string) => x !== k);
  log(p, c, 'تخطي خطوة', k, { note: reason });
  const cur = current(p, c);
  if (cur.stepKey === k) {
    moveOn(p, c, wf, k, cur.stageKey);
  }
  syncStatus(p, c);
  return ok();
}

/** تنفيذ إجراء على المسار (بيعدّل p في مكانه لو نجح — الخدمة بتتجاهل التعديل لو فشل) */
export function applyPathAction(p: J, inp: PathInput, c: C): PathResult {
  ensure(p, c);
  const wf = workflowOf(p, c);
  const k = inp.stepKey || '';
  switch (inp.action) {
    case 'start': {
      const f = find(wf, k); if (!f) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
      const gate = canEnterStage(p, f.stage.key, c); if (!gate.ok) return gate;
      const prev = current(p, c);
      setPosition(p, c, f.stage.key, k);
      log(p, c, 'بدء خطوة', k, { from: prev.stepKey, to: k });
      syncStatus(p, c); return ok();
    }
    case 'complete': return complete(p, c, k, { date: inp.date, notes: inp.note });
    case 'advance': {
      let at = current(p, c).stepKey;
      // المؤشر على خطوة خلصت: ننفّذ أول خطوة ناقصة بدل ما نعيد إتمام المنتهية (كان بينجح ومابيتحركش)
      if (settled(p, at, c)) {
        const next = flat(wf).find((x) => !settled(p, x.step.key, c) && canEnterStage(p, x.stage.key, c).ok);
        if (!next) return bad('NOTHING_TO_ADVANCE', 'مفيش خطوة ناقصة على المسار');
        setPosition(p, c, next.stage.key, next.step.key); at = next.step.key;
      }
      return complete(p, c, at, {});
    }
    case 'skip': return skip(p, c, k, inp.reason || '');
    case 'skipStage': {
      const reason = String(inp.reason || '').trim();
      if (!reason) return bad('REASON_REQUIRED', 'سبب التخطي مطلوب');
      const st = wf.find((x) => x.key === inp.stageKey);
      if (!st) return bad('UNKNOWN_STAGE', 'مرحلة غير موجودة');
      if (st.exclusive || st.steps.some((x) => x.stance)) return bad('STANCE_STAGE', 'مرحلة قرار القبول/الرفض لا يمكن تخطيها');
      let n = 0;
      for (const sp of st.steps) { if (settled(p, sp.key, c)) continue; if (skip(p, c, sp.key, reason).ok) n++; }
      if (!n) return bad('NOTHING_TO_SKIP', 'كل خطوات المرحلة منتهية بالفعل');
      log(p, c, 'تخطي مرحلة', st.steps[0].key, { note: reason });
      return ok();
    }
    case 'accept': {
      const f = find(wf, k);
      if (!f || !f.step.stance) return bad('NOT_STANCE', 'الخطوة دي مش خطوة موقف المشروع');
      p.tenderStance = 'accepted'; p.rejectReason = '';
      const m = metaFor(p, k);
      if (inp.note != null) m.notes = inp.note;
      if (m.status === 'rejected') m.status = 'in_progress';
      const r = complete(p, c, k, { notes: m.notes });
      // من غير المدير: الموقف ما يتغيّرش لحد ما يعتمد
      if (r.ok && !c.canApprove) p.tenderStance = '';
      else if (r.ok) log(p, c, 'قبول العرض', k, { note: inp.note || '' });
      return r;
    }
    case 'approve':
    case 'returnDoc': {
      // اعتماد كل الخطوات المستنية في مرحلة (كله أو مفيش)
      if (inp.action === 'approve' && !k && inp.stageKey) {
        const st = wf.find((x) => x.key === inp.stageKey);
        if (!st) return bad('UNKNOWN_STAGE', 'مرحلة غير موجودة');
        const waiting = st.steps.filter((x) => (p.stepMeta || {})[x.key]?.status === 'review');
        if (!waiting.length) return bad('NOTHING_TO_APPROVE', 'مفيش خطوات مستنية اعتماد في المرحلة دي');
        for (const sp of waiting) { const r = applyPathAction(p, { action: 'approve', stepKey: sp.key }, c); if (!r.ok) return r; }
        return ok();
      }
      const f = find(wf, k);
      if (!f) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
      const m = metaFor(p, k);
      if (m.status !== 'review') return bad('NOT_SUBMITTED', 'الخطوة دي مش مستنية اعتماد');
      if (inp.action === 'approve' && m.pendingSkip) return skip(p, c, k, s0(m.skipReason));
      if (inp.action === 'approve') return f.step.stance ? applyPathAction(p, { action: 'accept', stepKey: k }, c) : complete(p, c, k, {});
      const reason = String(inp.reason || '').trim();
      if (!reason) return bad('REASON_REQUIRED', 'سبب الإرجاع مطلوب');
      m.status = 'in_progress'; m.returnReason = reason; m.updatedAt = c.nowIso;
      if (m.pendingSkip) { m.pendingSkip = false; m.skipReason = ''; }
      log(p, c, 'إرجاع المستند', k, { note: reason });
      return ok();
    }
    case 'reject': {
      const reason = String(inp.reason || '').trim();
      if (!reason) return bad('REASON_REQUIRED', 'سبب الرفض مطلوب');
      const f = find(wf, k);
      if (!f || !f.step.stance) return bad('NOT_STANCE', 'الرفض متاح على خطوة موقف المشروع فقط');
      const m = metaFor(p, k);
      m.status = 'rejected'; m.rejectReason = reason; m.endDate = m.endDate || c.today; m.updatedAt = c.nowIso;
      p.completedSteps = p.completedSteps.filter((x: string) => x !== k);
      p.tenderStance = 'rejected'; p.rejectReason = reason;
      p.stageKey = f.stage.key; p.stepKey = k;
      log(p, c, 'رفض العرض', k, { note: reason });
      syncStatus(p, c); return ok();
    }
    case 'reopen': {
      const fl = flat(wf), i = fl.findIndex((x) => x.step.key === k);
      if (i < 0) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
      const cur = current(p, c), curIdx = fl.findIndex((x) => x.step.key === cur.stepKey);
      for (let j = i; j < fl.length; j++) {
        const kk = fl[j].step.key, m = p.stepMeta[kk];
        if (m && (m.status === 'done' || m.status === 'skipped' || m.status === 'rejected' || m.status === 'review')) { m.status = 'pending'; m.returnReason = ''; m.pendingSkip = false; m.skipReason = ''; m.rejectReason = ''; m.completedAt = ''; m.endDate = ''; }
        p.completedSteps = p.completedSteps.filter((x: string) => x !== kk);
        if (fl[j].step.stance) { p.tenderStance = ''; p.rejectReason = ''; }
      }
      setPosition(p, c, fl[i].stage.key, fl[i].step.key);
      log(p, c, curIdx > i ? 'رجوع لخطوة' : 'إعادة فتح خطوة', k, { from: cur.stepKey, to: k, note: inp.note || '' });
      syncStatus(p, c); return ok();
    }
    case 'comment': {
      if (!find(wf, k)) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
      const text = String(inp.note || '').trim();
      if (!text) return bad('TEXT_REQUIRED', 'اكتب التعليق أولاً');
      const m = metaFor(p, k);
      m.comments = [...(m.comments || []), { id: c.uid(), at: c.nowIso, user: c.userName, text }];
      m.updatedAt = c.nowIso;
      log(p, c, 'إضافة تعليق', k, { note: text });
      return ok();
    }
    // الحذف علامة بس (التعليق بيفضل محفوظ ويترجع) — ممنوع الحذف النهائي
    case 'deleteComment':
    case 'restoreComment': {
      if (!find(wf, k)) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
      const m = metaFor(p, k), remove = inp.action === 'deleteComment';
      const cm = ((m.comments || []) as J[]).find((x) => x.id === inp.commentId);
      if (!cm || !!cm.deletedAt === remove) return bad('UNKNOWN_COMMENT', 'التعليق غير موجود');
      cm.deletedAt = remove ? c.nowIso : ''; cm.deletedBy = remove ? c.userName : '';
      m.updatedAt = c.nowIso;
      log(p, c, remove ? 'حذف تعليق' : 'استرجاع تعليق', k, { note: cm.text });
      return ok();
    }
    case 'data': {
      if (!find(wf, k)) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
      const d = inp.data || {}, m = metaFor(p, k);
      const before = JSON.stringify([m.startDate, m.endDate, m.dueDate, m.responsible, m.notes]);
      for (const f of ['startDate', 'endDate', 'dueDate', 'responsible', 'notes']) if (d[f] !== undefined) m[f] = String(d[f] || '').trim();
      if (m.startDate && m.endDate && m.endDate < m.startDate) return bad('BAD_DATES', 'تاريخ النهاية قبل تاريخ البداية');
      // الميعاد المحسوب بيمشي مع تاريخ البداية؛ المكتوب بالإيد بيفضل زي ما هو
      const [oldStart, , oldDue] = JSON.parse(before) as (string | null)[];
      const wasAuto = !!oldDue && m.dueDate === oldDue && oldDue === autoDue(p, c, k, oldStart || '');
      if (m.startDate && (!m.dueDate || (wasAuto && m.startDate !== oldStart))) m.dueDate = autoDue(p, c, k, m.startDate);
      m.updatedAt = c.nowIso;
      if (before !== JSON.stringify([m.startDate, m.endDate, m.dueDate, m.responsible, m.notes])) log(p, c, 'تعديل بيانات خطوة', k);
      return ok();
    }
  }
  return bad('UNKNOWN_ACTION', 'إجراء غير معروف');
}

function liveComments(m: J): J[] { return ((m.comments || []) as J[]).filter((x) => !x.deletedAt); }

/** «المطلوب دلوقتي»: ناقص الخطوة الحالية، والخطوات الإلزامية اللي من غيرها المرحلة الجاية مقفولة */
function needsNow(p: J, c: C, cur: { wf: Stage[]; stageKey: string; stepKey: string }) {
  const at = cur.wf.findIndex((x) => x.key === cur.stageKey);
  const can = settled(p, cur.stepKey, c) ? null : canComplete(p, cur.stepKey, c);
  const before = cur.wf.slice(0, at + 1).filter((st) => st.gate !== 'none')
    .flatMap((st) => st.steps.filter((sp) => !sp.optional && sp.key !== cur.stepKey && !settled(p, sp.key, c)).map((sp) => ({ key: sp.key, label: sp.label, stageKey: st.key })));
  // الخطوة الحالية نفسها مقفولة (مشروع اتنقل لمرحلة متقدمة من غير ما اللي قبلها يخلص): نقول فين الناقص بدل «جاهزة»
  const blocked = canEnterStage(p, cur.stageKey, c).ok ? [] : cur.wf.slice(0, at).filter((st) => st.gate !== 'none')
    .map((st) => ({ stageKey: st.key, label: st.label, count: st.steps.filter((sp) => !sp.optional && !settled(p, sp.key, c)).length })).filter((x) => x.count);
  return { blocked, done: settled(p, cur.stepKey, c), missing: can && !can.ok ? ((can.extra?.missing as string[]) ?? []) : [], before, nextStage: cur.wf[at + 1]?.label ?? '' };
}

/** المسؤول: المكتوب على الخطوة، وللخطوة الحالية المسؤول الافتراضي لو مفيش مكتوب */
export function responsibleOf(p: J, c: C, k: string, curKey = current(p, c).stepKey): string {
  return String((p.stepMeta || {})[k]?.responsible || (k === curKey ? c.stepSettings?.[k]?.responsible : '') || '');
}
/** «مهامي»: خطوات المسار اللي ليها مسؤول ولسه ما خلصتش (المشروع المكتمل/المتوقف/الملغي برّه) */
export function openSteps(p: J, c: C) {
  if (TERMINAL.includes(normalizeProjectStatus(p, c))) return [];
  const cur = current(p, c).stepKey;
  return workflowOf(p, c).flatMap((st) => st.steps).map((sp) => {
    const m = (p.stepMeta || {})[sp.key] || {};
    return { key: sp.key, label: sp.label, responsible: responsibleOf(p, c, sp.key, cur).trim(), dueDate: String(m.dueDate || ''), status: m.status === 'review' ? 'review' : stepStatus(p, sp.key, c, cur) };
  }).filter((x) => x.responsible && x.status !== 'done' && x.status !== 'skipped' && x.status !== 'rejected');
}

/** عرض المسار للواجهة: المراحل والخطوات وحالة كل خطوة */
export function pathView(p: J, c: C) {
  const cur = current(p, c);
  const stages = cur.wf.map((st) => ({
    key: st.key, label: st.label, exclusive: st.exclusive, gate: st.gate, enter: canEnterStage(p, st.key, c).ok,
    steps: st.steps.map((sp) => {
      const m = (p.stepMeta || {})[sp.key] || {};
      return { key: sp.key, label: sp.label, optional: sp.optional, stance: sp.stance, needsAttach: sp.needsAttach, needsReason: sp.needsReason, status: m.status === 'review' ? 'review' : stepStatus(p, sp.key, c), submittedBy: m.submittedBy || '', pendingSkip: !!m.pendingSkip, returnReason: m.returnReason || '', ...stepHint(sp, c.stepSettings),
        startDate: m.startDate || '', endDate: m.endDate || '', dueDate: m.dueDate || '', responsible: responsibleOf(p, c, sp.key, cur.stepKey), notes: m.notes || '', skipReason: m.skipReason || '', rejectReason: m.rejectReason || '',
        comments: (m.comments || []) as J[],
        legacyFiles: ((p.stepFiles || {})[sp.key] || []).map((d: J) => ({ id: d.id, name: d.name, storedName: d.storedName, date: d.date })) };
    }),
  }));
  const status = p.status ? normalizeProjectStatus(p, c) : canonicalStatus(p.status, c);
  return { stageKey: cur.stageKey, stepKey: cur.stepKey, tenderStance: p.tenderStance || '', rejectReason: p.rejectReason || '', status, terminal: TERMINAL.includes(status), stages, needs: needsNow(p, c, cur), history: (p.pathHistory || []).slice(-100).reverse() };
}
