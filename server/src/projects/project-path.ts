import { canonicalStatus, current, J, stepStatus, Stage, TERMINAL, WfCtx, workflowOf } from './project-rules';

/**
 * مسار المشروع التفاعلي (project-workflow.js القديم): الخطوات والمناقصة (قبول/رفض) — دوال صرفة بتعدّل المشروع في مكانه
 * زي القديم (pwStart/pwComplete/pwSkip/pwSkipStage/pwAccept/pwReject/pwReopen/pwSetStepData). مفيش كتابة هنا: الخدمة
 * هي اللي بتحفظ عن طريق DataService.sync بنفس قواعد الصلاحيات و rev.
 */
export type PathAction = 'start' | 'complete' | 'advance' | 'skip' | 'skipStage' | 'accept' | 'reject' | 'reopen' | 'data' | 'comment' | 'deleteComment' | 'restoreComment';
export interface PathInput { action: PathAction; stepKey?: string; stageKey?: string; reason?: string; note?: string; date?: string; data?: J; commentId?: string }
export type PathResult = { ok: true } | { ok: false; code: string; msg: string; extra?: J };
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
  m.updatedAt = c.nowIso;
}
const settled = (p: J, k: string, c: C) => { const x = stepStatus(p, k, c); return x === 'done' || x === 'skipped'; };

/** pwSyncStatus: يزامن نص المرحلة (status) مع الموضع، ويتعامل مع مرفوض/متوقف/مكتمل */
function syncStatus(p: J, c: C) {
  const cur = current(p, c);
  if (p.tenderStance === 'rejected') { if (p.status !== 'ملغي') { p.statusBeforeReject = cur.stage.label; p.status = 'ملغي'; } return; }
  if (p.status === 'ملغي' && p.statusBeforeReject) { p.status = p.statusBeforeReject; p.statusBeforeReject = ''; }
  if (p.status === 'متوقف') return;
  const last = cur.wf[cur.wf.length - 1], lastStep = last.steps[last.steps.length - 1];
  const finished = last.steps.every((sp) => { const x = stepStatus(p, sp.key, c); return x === 'done' || x === 'skipped' || (sp.optional && x === 'pending'); }) && stepStatus(p, lastStep.key, c) === 'done';
  p.status = finished ? 'مكتمل' : cur.stage.label;
}

function canComplete(p: J, k: string, c: C): PathResult {
  const f = find(workflowOf(p, c), k);
  if (!f) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
  const missing: string[] = [];
  // المرفقات بتتحفظ في ملفات الخطوة (stepFiles) لو موجودة
  if (f.step.needsAttach && !((p.stepFiles || {})[k] || []).length && !(c.attached || []).includes(k)) missing.push('مرفق');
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
  m.status = 'done'; m.skipReason = ''; if (!m.startDate) m.startDate = c.today;
  m.endDate = opts.date || m.endDate || c.today; m.completedAt = c.nowIso; m.completedBy = c.userName; m.updatedAt = c.nowIso;
  if (opts.notes != null) m.notes = opts.notes;
  if (!p.completedSteps.includes(k)) p.completedSteps.push(k);
  log(p, c, 'إتمام خطوة', k, { note: m.notes || '' });
  const cur = current(p, c);
  if (cur.stepKey === k && opts.advance !== false) {
    const fl = flat(wf), i = fl.findIndex((x) => x.step.key === k);
    const nxt = fl.slice(i + 1).find((x) => !settled(p, x.step.key, c));
    if (nxt && (nxt.stage.key === cur.stageKey || canEnterStage(p, nxt.stage.key, c).ok)) setPosition(p, c, nxt.stage.key, nxt.step.key);
  }
  syncStatus(p, c);
  return ok();
}
function skip(p: J, c: C, k: string, reason: string): PathResult {
  reason = String(reason || '').trim();
  if (!reason) return bad('REASON_REQUIRED', 'سبب التخطي مطلوب');
  const wf = workflowOf(p, c);
  const f = find(wf, k);
  if (!f) return bad('UNKNOWN_STEP', 'خطوة غير موجودة');
  if (f.step.stance) return bad('STANCE_STEP', 'موقف المشروع يتحدد بقبول أو رفض — مش بالتخطي');
  const m = metaFor(p, k);
  m.status = 'skipped'; m.skipReason = reason; m.skippedAt = c.today; m.updatedAt = c.nowIso;
  p.completedSteps = p.completedSteps.filter((x: string) => x !== k);
  log(p, c, 'تخطي خطوة', k, { note: reason });
  const cur = current(p, c);
  if (cur.stepKey === k) {
    const fl = flat(wf), i = fl.findIndex((x) => x.step.key === k);
    const nxt = fl.slice(i + 1).find((x) => !settled(p, x.step.key, c));
    if (nxt && (nxt.stage.key === cur.stageKey || canEnterStage(p, nxt.stage.key, c).ok)) setPosition(p, c, nxt.stage.key, nxt.step.key);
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
    case 'advance': return complete(p, c, current(p, c).stepKey, {});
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
      if (r.ok) log(p, c, 'قبول العرض', k, { note: inp.note || '' });
      return r;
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
        if (m && (m.status === 'done' || m.status === 'skipped' || m.status === 'rejected')) { m.status = 'pending'; m.skipReason = ''; m.rejectReason = ''; m.completedAt = ''; if (j === i) m.endDate = ''; }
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
      m.updatedAt = c.nowIso;
      if (before !== JSON.stringify([m.startDate, m.endDate, m.dueDate, m.responsible, m.notes])) log(p, c, 'تعديل بيانات خطوة', k);
      return ok();
    }
  }
  return bad('UNKNOWN_ACTION', 'إجراء غير معروف');
}

function liveComments(m: J): J[] { return ((m.comments || []) as J[]).filter((x) => !x.deletedAt); }

/** عرض المسار للواجهة: المراحل والخطوات وحالة كل خطوة */
export function pathView(p: J, c: C) {
  const cur = current(p, c);
  const stages = cur.wf.map((st) => ({
    key: st.key, label: st.label, exclusive: st.exclusive, gate: st.gate, enter: canEnterStage(p, st.key, c).ok,
    steps: st.steps.map((sp) => {
      const m = (p.stepMeta || {})[sp.key] || {};
      return { key: sp.key, label: sp.label, optional: sp.optional, stance: sp.stance, needsAttach: sp.needsAttach, needsReason: sp.needsReason, status: stepStatus(p, sp.key, c),
        startDate: m.startDate || '', endDate: m.endDate || '', dueDate: m.dueDate || '', responsible: m.responsible || '', notes: m.notes || '', skipReason: m.skipReason || '', rejectReason: m.rejectReason || '',
        comments: (m.comments || []) as J[],
        legacyFiles: ((p.stepFiles || {})[sp.key] || []).map((d: J) => ({ id: d.id, name: d.name, storedName: d.storedName, date: d.date })) };
    }),
  }));
  const status = canonicalStatus(p.status, c);
  return { stageKey: cur.stageKey, stepKey: cur.stepKey, tenderStance: p.tenderStance || '', rejectReason: p.rejectReason || '', status, terminal: TERMINAL.includes(status), stages, history: (p.pathHistory || []).slice(-100).reverse() };
}
