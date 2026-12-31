/**
 * الدفعة بشيك ارتدّ مابقتش سداد: المستحق رجع من يوم الارتداد (إشعار مسجّل في cheque_settlements).
 * شروط SQL بس، بتتحط جوه استعلامات كل قسم عشان الكل يحسب نفس الرقم. `id`: تعبير معرّف الدفعة.
 */
export const bouncedOn = (type: string, id: string): string =>
  `(SELECT q.settle_date FROM cheque_settlements q WHERE q.source_type = '${type}' AND q.source_id = ${id}::text AND q.status = 'مسجّل' AND q.outcome = 'bounced')`;
/** لسه محسوبة سداد: شيكها ماارتدّش، أو ارتدّ بعد التاريخ (`asOf`: تعبير التاريخ، ومن غيره = لحد دلوقتي) */
export const stands = (type: string, id: string, asOf?: string): string => (asOf ? `coalesce(${bouncedOn(type, id)} > ${asOf}::date, true)` : `${bouncedOn(type, id)} IS NULL`);
