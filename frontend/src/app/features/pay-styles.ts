/** شكل نوافذ الدفع (الصرف الموحّد، والدفع لكذا شخص، والبدل والخصم): الملخص والجدول القابل للكتابة والتنبيهات */
export const PAY_STYLES = `
  .pay-hint { margin: 12px 0 0; font-size: 13px; color: #57513f; }
  .pay-h { margin: 16px 0 8px; font-size: 14.5px; }
  .pay-rows { max-height: 300px; overflow: auto; margin-top: 12px; }
  .pay-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .pay-rows td small { font-size: 11.5px; color: #6b6555; font-weight: 500; }
  .pay-rows .input.pay-amt { width: 130px; height: 38px; min-height: 0; box-sizing: border-box; font-weight: 700; font-variant-numeric: tabular-nums; }
  .pay-rows input[type='checkbox'], .pay-adv input { width: 19px; height: 19px; accent-color: #8a6a1c; cursor: pointer; }
  .pay-x { width: 32px; height: 32px; border: 0; border-radius: 8px; background: none; color: #8e2626; font-size: 20px; line-height: 1; cursor: pointer; }
  .pay-x:hover { background: #fbeaea; }
  .pay-sum { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin: 14px 0; padding: 14px 18px; border: 1px solid #d8cdaf; border-radius: 14px; background: #faf6ea; }
  .pay-sum small { display: block; font-size: 12.5px; color: #57513f; }
  .pay-sum b { font-size: 20px; font-variant-numeric: tabular-nums; }
  .pay-sum.pay-four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .pay-sum:has(.pay-amt) b { display: flex; align-items: center; min-height: 45px; }
  .pay-sum .input.pay-amt { width: 100%; height: 42px; min-height: 0; margin-top: 3px; box-sizing: border-box; font-size: 17px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .pay-rows td small.pay-open { display: block; margin-top: 2px; }
  .pay-warn { color: #8e2626; font-weight: 700; }
  .pay-bad { margin: 12px 0; padding: 12px 14px; border-radius: 12px; background: #fbeaea; color: #8e2626; font-weight: 700; }
  .pay-adv { display: flex; align-items: center; gap: 10px; margin: 12px 0; padding: 12px 14px; border-radius: 12px; background: #fde8cf; color: #6a3a00; font-size: 14px; font-weight: 700; cursor: pointer; }
  .pay-adv input { flex: none; }
  .pay-why { margin-inline-end: auto; align-self: center; font-size: 13px; color: #57513f; }
  .modal-footer .btn:disabled, .modal-close:disabled { opacity: .45; cursor: not-allowed; }
  @media (max-width: 640px) {
    .pay-sum { grid-template-columns: 1fr; gap: 10px; } .pay-sum.pay-four { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .pay-why { flex-basis: 100%; }
  }
`;

/** رابط مستند أو قيد جوه جدول: بنفس شكل اسم الجهة */
export const PAY_LINKS = 'td a { color: inherit; font-weight: 700; text-underline-offset: 3px; }';

/**
 * جدول عليه pay-cards بيتحول لكروت في الشاشة الضيقة: خانتين جمب بعض على الموبايل وتلاتة على التابلت، والعنوان من data-label (ui-enhancer).
 * pay-all = «علّم على الكل» مكان خانة الرأس (ظاهر مع الكروت بس)، pay-top = الاسم فوق لوحده، pay-full = بعرض الكارت، pay-pick = مربع التحديد، pay-del = زرار الشيل. الـ id جوه ‎:is عشان يغلب قواعد الجداول العامة.
 */
export const PAY_CARDS = `
  .pay-all { display: none; }
  @media screen and (max-width: 1000px) {
    .pay-all { display: flex; align-items: center; gap: 10px; margin: 0 14px 10px; font-size: 14px; font-weight: 700; } .pay-all input { width: 19px; height: 19px; accent-color: #8a6a1c; }
    .table-wrap:has(> .pay-cards) { overflow: visible; max-height: none; border: 0; box-shadow: none; background: none; }
    :is(.pay-cards, #pay-cards), :is(.pay-cards, #pay-cards) tbody { display: block; width: 100%; min-width: 0; overflow: visible; border: 0; border-radius: 0; box-shadow: none; background: none; }
    :is(.pay-cards, #pay-cards) thead { display: none; }
    :is(.pay-cards, #pay-cards) tr { position: relative; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 14px; margin-bottom: 10px; padding: 14px; border: 1px solid #d8cdaf; border-radius: 16px; background: #fff; }
    :is(.pay-cards, #pay-cards) tr td { display: flex; justify-content: space-between; align-items: center; gap: 8px; width: auto; min-width: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; white-space: normal; overflow-wrap: anywhere; text-align: start; }
    :is(.pay-cards, #pay-cards) tr td:is(.pay-num, .oi-left, .pi-num, .dm-num, .pl-num) { flex-wrap: wrap; white-space: nowrap; } :is(.pay-cards, #pay-cards) tr td.oi-left small { flex: 1 0 100%; white-space: normal; }
    :is(.pay-cards, #pay-cards) tr td[data-label]::before { content: attr(data-label); flex: none; font-size: 12px; font-weight: 700; color: #6b6555; }
    :is(.pay-cards, #pay-cards) tr td.pay-top, :is(.pay-cards, #pay-cards) tr td.pay-full { grid-column: 1 / -1; }
    :is(.pay-cards, #pay-cards) tr td.pay-top { display: block; padding-inline-end: 34px !important; } :is(.pay-cards, #pay-cards) tr td.pay-top::before { display: none; }
    :is(.pay-cards, #pay-cards) tr td.pay-pick { position: absolute; top: 15px; inset-inline-start: 14px; } :is(.pay-cards, #pay-cards) tr td.pay-pick:not(:empty) ~ td.pay-top { padding-inline: 32px 0 !important; }
    :is(.pay-cards, #pay-cards) tr td.pay-del { position: absolute; top: 7px; inset-inline-end: 7px; }
    :is(.pay-cards, #pay-cards) tr td.pay-full > .btn { width: 100%; min-height: 40px; justify-content: center; } :is(.pay-cards, #pay-cards) tr td:empty { display: none; }
  }
  @media screen and (max-width: 640px) { :is(.pay-cards, #pay-cards) tr { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
`;
