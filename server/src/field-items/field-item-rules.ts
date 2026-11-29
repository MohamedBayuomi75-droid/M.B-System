/**
 * بنود السلامة والجودة — القواعد المشتركة (9.1، DEC-0146). جديد بالكامل (مفيش أصل في البرنامج القديم).
 *  - الأنواع والبادئات (د-7)، والأولويات، والحالات وانتقالاتها (د-2)، وشروط الإغلاق (د-3).
 */
export type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const KINDS = [
  { code: 'obs', prefix: 'OBS', label: 'ملاحظة ميدانية' },
  { code: 'incident', prefix: 'INC', label: 'حادث' },
  { code: 'risk', prefix: 'RSK', label: 'خطر' },
  { code: 'inspection', prefix: 'INS', label: 'تفتيش' },
  { code: 'car', prefix: 'CAR', label: 'إجراء تصحيحي' },
  { code: 'ir', prefix: 'IR', label: 'طلب فحص' },
  { code: 'ncr', prefix: 'NCR', label: 'عدم مطابقة' },
  { code: 'handover', prefix: 'HO', label: 'محضر استلام' },
] as const;
export type Kind = (typeof KINDS)[number]['code'];
/** الأنواع اللي ليها شاشة تسجيل جاهزة — الباقي بيتفتح مع حزمته (9.2–9.5) */
export const ENABLED_KINDS: readonly Kind[] = ['obs', 'incident', 'risk', 'inspection', 'car', 'ir', 'ncr', 'handover'];
export const PRIORITIES = [{ code: 'low', label: 'منخفضة' }, { code: 'medium', label: 'متوسطة' }, { code: 'high', label: 'عالية' }, { code: 'critical', label: 'حرجة' }] as const;
export const STATUSES = [{ code: 'open', label: 'مفتوح' }, { code: 'in_progress', label: 'قيد التنفيذ' }, { code: 'pending_verification', label: 'مستني تحقق' }, { code: 'closed', label: 'مقفول' }] as const;
export type Status = (typeof STATUSES)[number]['code'];
/** الانتقالات المسموحة؛ الرجوع (للخلف) لازم ملاحظة */
export const TRANSITIONS: Record<Status, Status[]> = {
  open: ['in_progress', 'pending_verification'],
  in_progress: ['pending_verification', 'open'],
  pending_verification: ['closed', 'in_progress'],
  closed: ['in_progress'],
};
const ORDER: Status[] = ['open', 'in_progress', 'pending_verification', 'closed'];
export const isBackward = (from: Status, to: Status) => ORDER.indexOf(to) < ORDER.indexOf(from);
export const prefixOf = (kind: string) => (KINDS.find((k) => k.code === kind) || KINDS[0]).prefix;
export const labelOf = (list: readonly { code: string; label: string }[], code: string) => (list.find((x) => x.code === code) || { label: code }).label;
export const numberOf = (kind: string, year: string, n: number) => `${prefixOf(kind)}-${year}-${String(n).padStart(5, '0')}`;

/** هل الانتقال ده مسموح؟ رسالة الرفض بالعربي أو null */
export function transitionError(item: { status: Status; opened_by: string }, to: Status, by: string, note: string, evidenceCount: number): string | null {
  if (!TRANSITIONS[item.status]?.includes(to)) return `مينفعش البند يروح من «${labelOf(STATUSES, item.status)}» لـ «${labelOf(STATUSES, to)}»`;
  if (isBackward(item.status, to) && !note.trim()) return 'اكتب سبب الرجوع';
  if (to === 'closed') {
    if (item.opened_by === by) return 'الإغلاق لازم يكون من شخص غير اللي فتح البند';
    if (!note.trim()) return 'اكتب ملاحظة الإغلاق';
    if (evidenceCount < 1) return 'ارفع دليل الإغلاق (صورة أو ملف) الأول';
  }
  return null;
}
export const isOverdue = (r: { status: string; due_date: string | null }, today: string) => r.status !== 'closed' && !!r.due_date && r.due_date < today;

// ---------------- 9.2 السلامة: تفاصيل الأنواع (DEC-0146 د-1، د-4)
export const INCIDENT_TYPES = [{ code: 'injury', label: 'إصابة' }, { code: 'near_miss', label: 'قريب من الحادث' }, { code: 'equipment_damage', label: 'تلف معدات' }, { code: 'environmental', label: 'بيئي' }] as const;
export const CHECK_RESULTS = [{ code: 'ok', label: 'مطابق' }, { code: 'nok', label: 'مش مطابق' }, { code: 'na', label: 'مش منطبق' }] as const;
/** قايمة الفحص الافتراضية للتفتيش (بتتعدّل في النموذج) */
export const DEFAULT_CHECKLIST = ['معدات الوقاية الشخصية (خوذة، وحذاء، وسترة عاكسة)', 'السقالات والحواجز وحماية الحواف', 'التوصيلات الكهربائية والكابلات', 'طفايات الحريق ومخارج الطوارئ', 'نظافة الموقع وترتيب المواد', 'حالة المعدات وتصاريح تشغيلها', 'الحفر والخنادق وتدعيمها', 'اللافتات والتحذيرات', 'صندوق الإسعافات الأولية', 'تخزين المواد الخطرة'];
/** مصفوفة المخاطر 5×5 (د-4): منخفض ≤ 4، ومتوسط 5–9، وعالي 10–16، وحرج ≥ 17 */
export const riskLevel = (score: number): 'low' | 'medium' | 'high' | 'critical' => (score >= 17 ? 'critical' : score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low');
const int15 = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null; };
const str = (v: unknown, max = 2000) => String(v ?? '').trim().slice(0, max);

/** تفاصيل النوع بعد التحقق والتطبيع — أو رسالة خطأ. `priority` لو النوع بيحددها (الخطر بدرجته) */
export function normalizeDetails(kind: string, d: J, ctx: { workerIds: Set<string>; equipmentIds: Set<string> }): { details: J; priority?: string } | string {
  if (kind === 'incident') {
    const type = INCIDENT_TYPES.some((t) => t.code === d.incidentType) ? d.incidentType : null;
    if (!type) return 'اختار نوع الحادث';
    const injuredWorkers = (Array.isArray(d.injuredWorkers) ? d.injuredWorkers : []).map(String).filter((x: string) => ctx.workerIds.has(x));
    const injured = Math.max(Number.isInteger(Number(d.injured)) && Number(d.injured) >= 0 ? Number(d.injured) : 0, injuredWorkers.length);
    if (type === 'injury' && injured < 1) return 'حادث الإصابة لازم يبقى فيه مصاب واحد على الأقل';
    const equipmentId = d.equipmentId && ctx.equipmentIds.has(String(d.equipmentId)) ? String(d.equipmentId) : '';
    if (type === 'equipment_damage' && !equipmentId) return 'اختار المعدة اللي اتضررت';
    const inv = d.investigation && typeof d.investigation === 'object' ? d.investigation : {};
    return { details: { incidentType: type, injured, injuredWorkers, equipmentId, location: str(d.location, 300), immediateAction: str(d.immediateAction),
      investigation: { directCause: str(inv.directCause), rootCause: str(inv.rootCause), lessons: str(inv.lessons) } } };
  }
  if (kind === 'risk') {
    const l = int15(d.likelihood), i = int15(d.impact);
    if (!str(d.activity, 300) || !str(d.hazard, 300)) return 'اكتب النشاط والخطر';
    if (!l || !i) return 'الاحتمال والأثر من 1 لـ 5';
    const rl = d.residualLikelihood == null || d.residualLikelihood === '' ? null : int15(d.residualLikelihood);
    const ri = d.residualImpact == null || d.residualImpact === '' ? null : int15(d.residualImpact);
    if ((d.residualLikelihood != null && d.residualLikelihood !== '' && !rl) || (d.residualImpact != null && d.residualImpact !== '' && !ri)) return 'الاحتمال والأثر بعد الإجراءات من 1 لـ 5';
    if ((rl && !ri) || (!rl && ri)) return 'اكتب الاحتمال والأثر بعد الإجراءات الاتنين';
    const score = l * i, level = riskLevel(score), rs = rl && ri ? rl * ri : null;
    if (rs != null && rs > score) return 'الدرجة بعد الإجراءات مينفعش تبقى أعلى من قبلها';
    return { details: { activity: str(d.activity, 300), hazard: str(d.hazard, 300), likelihood: l, impact: i, score, level, controls: str(d.controls),
      residualLikelihood: rl, residualImpact: ri, residualScore: rs, residualLevel: rs != null ? riskLevel(rs) : null }, priority: level };
  }
  if (kind === 'inspection') {
    const raw = Array.isArray(d.checklist) ? d.checklist : [];
    const checklist = raw.map((x: J) => ({ item: str(x && x.item, 300), result: CHECK_RESULTS.some((r) => r.code === x?.result) ? x.result : '', note: str(x && x.note, 1000), linkedItemId: x && x.linkedItemId ? String(x.linkedItemId) : null }))
      .filter((x: J) => x.item);
    if (!checklist.length) return 'قايمة الفحص فاضية';
    if (checklist.some((x: J) => !x.result)) return 'كل بند في قايمة الفحص لازم ياخد نتيجة';
    if (checklist.some((x: J) => x.result === 'nok' && !x.note)) return 'اكتب ملاحظة لكل بند «مش مطابق»';
    return { details: { area: str(d.area, 300), checklist, ok: checklist.filter((x: J) => x.result === 'ok').length, nok: checklist.filter((x: J) => x.result === 'nok').length } };
  }
  if (kind === 'car') {
    if (!CAR_TYPES.some((t) => t.code === d.actionType)) return 'اختار نوع الإجراء (تصحيحي ولا وقائي)';
    if (!str(d.action)) return 'اكتب الإجراء المطلوب';
    // التحقق من الفعالية بيتسجّل من «التحقق» بس (verify)، مش من النموذج
    return { details: { actionType: d.actionType, rootCause: str(d.rootCause), action: str(d.action), verification: { result: '', note: '', by: null, at: null } } };
  }
  if (kind === 'ir') {
    if (!str(d.element, 300)) return 'اكتب البند المطلوب فحصه';
    const result = IR_RESULTS.some((r) => r.code === d.result) ? d.result : '';
    if (d.result && !result) return 'نتيجة الفحص غير معروفة';
    if (result && result !== 'accepted' && !str(d.resultNote)) return 'اكتب ملاحظات الفحص';
    return { details: { element: str(d.element, 300), location: str(d.location, 300), result, resultNote: str(d.resultNote), ncrId: null } };
  }
  if (kind === 'ncr') {
    const disposition = NCR_DISPOSITIONS.some((r) => r.code === d.disposition) ? d.disposition : '';
    if (d.disposition && !disposition) return 'القرار غير معروف';
    const cost = d.estimatedCost == null || d.estimatedCost === '' ? null : Number(d.estimatedCost);
    if (cost != null && !(Number.isFinite(cost) && cost >= 0)) return 'التكلفة التقريبية رقم مش سالب';
    return { details: { spec: str(d.spec, 1000), disposition, estimatedCost: cost } };
  }
  if (kind === 'handover') {
    if (!HANDOVER_TYPES.some((t) => t.code === d.handoverType)) return 'اختار نوع الاستلام (ابتدائي ولا نهائي)';
    const result = HANDOVER_RESULTS.some((r) => r.code === d.result) ? d.result : '';
    if (d.result && !result) return 'نتيجة الاستلام غير معروفة';
    const remarks = (Array.isArray(d.remarks) ? d.remarks : []).map((x: J) => ({ text: str(x && x.text, 300), severity: x?.severity === 'major' ? 'major' : 'minor', linkedItemId: x && x.linkedItemId ? String(x.linkedItemId) : null }))
      .filter((x: J) => x.text);
    if (result === 'accepted_with_remarks' && !remarks.length) return 'الاستلام بملاحظات لازم يبقى فيه ملاحظة واحدة على الأقل';
    return { details: { handoverType: d.handoverType, attendees: str(d.attendees, 1000), result, remarks, major: remarks.filter((x: J) => x.severity === 'major').length } };
  }
  return { details: d && typeof d === 'object' ? d : {} };
}
/** شروط إضافية قبل التحقق / الإغلاق حسب النوع. `openLinked` = البنود المفتوحة اللي مصدرها البند ده (متابعات التفتيش والإجراءات التصحيحية) */
export function kindTransitionError(kind: string, details: J, to: Status, openLinked: number): string | null {
  if (kind === 'incident' && (to === 'pending_verification' || to === 'closed') && (!details?.investigation?.directCause || !details?.investigation?.rootCause)) return 'اكتب التحقيق (السبب المباشر والسبب الجذري) الأول';
  if (kind === 'car' && to === 'closed') {
    const v = details?.verification?.result;
    if (v === 'not_effective') return 'الإجراء طلع مش فعّال — رجّعه «قيد التنفيذ» وعدّل الإجراء';
    if (v !== 'effective') return 'سجّل التحقق من الفعالية الأول';
  }
  const toReview = to === 'pending_verification' || to === 'closed';
  if (kind === 'ir' && toReview && !details?.result) return 'سجّل نتيجة الفحص الأول';
  if (kind === 'handover' && toReview && !details?.result) return 'سجّل نتيجة الاستلام الأول';
  if (kind === 'ncr' && toReview && !details?.disposition) return 'اختار القرار (إصلاح، أو إعادة تنفيذ، أو قبول كما هو، أو رفض) الأول';
  if (to === 'closed' && openLinked > 0) {
    if (kind === 'inspection') return `فيه ${openLinked} بند متابعة من التفتيش لسه مفتوح`;
    if (kind === 'ir') return `فيه ${openLinked} عدم مطابقة مربوطة لسه مفتوحة`;
    if (kind === 'handover') return `فيه ${openLinked} ملاحظة من المحضر لسه مفتوحة`;
    return `فيه ${openLinked} إجراء تصحيحي مربوط لسه مفتوح`;
  }
  return null;
}

// ---------------- 9.3 الإجراءات التصحيحية والوقائية (DEC-0146 د-1)
export const CAR_TYPES = [{ code: 'corrective', label: 'تصحيحي' }, { code: 'preventive', label: 'وقائي' }] as const;
/** الأنواع اللي ينفع الإجراء يتفتح منها (عدم المطابقة مع 9.4) */
export const CAR_SOURCE_KINDS = ['obs', 'incident', 'risk', 'inspection', 'ncr'] as const;
export const EFFECTIVENESS = [{ code: 'effective', label: 'فعّال' }, { code: 'not_effective', label: 'مش فعّال' }] as const;

// ---------------- 9.4 الجودة: طلبات الفحص وعدم المطابقة (DEC-0146 د-1)
export const IR_RESULTS = [{ code: 'accepted', label: 'مقبول' }, { code: 'accepted_with_comments', label: 'مقبول بملاحظات' }, { code: 'rejected', label: 'مرفوض' }] as const;
export const NCR_DISPOSITIONS = [{ code: 'repair', label: 'إصلاح' }, { code: 'rework', label: 'إعادة تنفيذ' }, { code: 'use_as_is', label: 'قبول كما هو' }, { code: 'reject', label: 'رفض' }] as const;

// ---------------- 9.5 محاضر الاستلام (DEC-0146 د-1، د-5)
export const HANDOVER_TYPES = [{ code: 'preliminary', label: 'ابتدائي' }, { code: 'final', label: 'نهائي' }] as const;
export const HANDOVER_RESULTS = [{ code: 'accepted', label: 'مقبول' }, { code: 'accepted_with_remarks', label: 'مقبول بملاحظات' }, { code: 'rejected', label: 'مرفوض' }] as const;
export const REMARK_SEVERITIES = [{ code: 'major', label: 'مهمة' }, { code: 'minor', label: 'بسيطة' }] as const;
/** خطوات مسار المشروع اللي بيتحذّر عليها (د-5: تحذير مش منع) */
export const HANDOVER_STEPS: Record<string, 'preliminary' | 'final'> = { prelim_hand: 'preliminary', final_hand: 'final' };
/**
 * التحذير قبل تعليم خطوة التسليم (د-5): مفيش محضر من النوع ده، أو آخر محضر من غير نتيجة أو «مرفوض»، أو فيه ملاحظات مهمة لسه مفتوحة.
 * `records` محاضر المشروع من النوع ده (الأحدث الأول)، و`openBySeverity` الملاحظات المفتوحة لآخر محضر.
 */
export function handoverWarning(type: 'preliminary' | 'final', latest: J | null, open: { major: number; minor: number }): string | null {
  const label = type === 'final' ? 'النهائي' : 'الابتدائي';
  if (!latest) return `مفيش محضر استلام ${label} مسجّل للمشروع`;
  if (!latest.details?.result) return `محضر الاستلام ${label} (${latest.number}) لسه من غير نتيجة`;
  if (latest.details.result === 'rejected') return `محضر الاستلام ${label} (${latest.number}) نتيجته «مرفوض»`;
  if (open.major > 0) return `فيه ${open.major} ملاحظة مهمة من محضر الاستلام ${label} (${latest.number}) لسه مفتوحة`;
  return null;
}
