/**
 * 11.6: أسماء عربية لتقرير سجل التدقيق — المصدر، والسجل (collection / نوع الحدث)، والعملية. اللي مش معروف بيظهر بكوده زي ما هو.
 */
export const SOURCE_LABEL: Record<string, string> = { data: 'تعديل بيانات', event: 'حدث في موديول', security: 'أمان وإدارة' };

export const ENTITY_LABEL: Record<string, string> = {
  projects: 'المشاريع', projectDaily: 'يوميات المشاريع', projectPlans: 'خطط المشاريع', workers: 'العمال', supervisors: 'المشرفين', drivers: 'السواقين', employees: 'الموظفين',
  workerAttendance: 'اليوميات (الحضور)', attendance: 'حضور الموظفين', workerPayments: 'صرف العمالة', supervisorPayments: 'صرف المشرفين', driverPayments: 'صرف السواقين',
  workerPenalties: 'خصومات العمال', employeePenalties: 'خصومات الموظفين', supervisorExpenses: 'مصاريف المشرفين', payments: 'المدفوعات', payroll: 'المرتبات', leaves: 'الإجازات',
  expenses: 'المصروفات', costs: 'التكاليف', equipment: 'المعدات', equipmentDaily: 'يوميات المعدات', equipmentLogs: 'سجل المعدات', fuelLogs: 'الوقود',
  'ledger.suppliers': 'الموردين', 'ledger.invoices': 'فواتير الموردين', 'ledger.payments': 'مدفوعات الموردين',
  'warehouses.items': 'أصناف المخازن', 'warehouses.locations': 'المخازن', 'warehouses.movements': 'حركات المخازن', 'warehouses.stocktakes': 'الجرد', 'warehouses.settings': 'إعدادات المخازن',
  'clients.customers': 'العملاء', 'clients.contracts': 'عقود العملاء', 'clients.invoices': 'فواتير العملاء', 'clients.collections': 'تحصيلات العملاء', 'clients.guarantees': 'خطابات الضمان',
  departments: 'الأقسام', settings: 'الإعدادات', transfers: 'النقل بين المشاريع', resourceTransfers: 'نقل الموارد', performanceReviews: 'تقييم الأداء', personDocuments: 'مستندات الأشخاص',
  attachments: 'المرفقات', dailyTasks: 'المهام اليومية', followUps: 'متابعة المواعيد', followDepts: 'أقسام المتابعة', delegations: 'التفويضات', $doc: 'الإعدادات والقوائم',
  // أحداث الموديولات (aggregate_type)
  project: 'المشاريع', worker: 'العمال', leave: 'الإجازات', cost: 'التكاليف', payment: 'صرف العمالة', daily: 'اليوميات', 'field-item': 'بنود السلامة والجودة',
  'supplier-invoice': 'فواتير الموردين', 'supplier-payment': 'مدفوعات الموردين', 'gl-journal': 'قيود المحاسبة', 'fixed-asset': 'الأصول الثابتة', client_guarantees: 'خطابات الضمان', received_guarantees: 'خطابات الضمان الواردة', 'gl-opening': 'الأرصدة الافتتاحية', 'gl-posting-batch': 'الترحيل للمحاسبة',
  // أحداث الأمان والإدارة (entity)
  users: 'المستخدمين', auth: 'الدخول', approvals: 'الاعتمادات', tax: 'الضرايب', formula: 'المعادلات', stock: 'المخزون',
};

const OP: Record<string, string> = { insert: 'إضافة', update: 'تعديل', delete: 'حذف' };
const VERB: Record<string, string> = {
  created: 'إنشاء', updated: 'تعديل', deleted: 'حذف', posted: 'ترحيل', cancelled: 'إلغاء', canceled: 'إلغاء', closed: 'قفل', reopened: 'إعادة فتح', submitted: 'إرسال للاعتماد',
  approved: 'اعتماد', rejected: 'رفض', reversed: 'عكس', voided: 'إلغاء', paid: 'صرف', allocated: 'ربط', transferred: 'نقل', imported: 'استيراد', synced: 'مزامنة',
  'disposal-created': 'تسجيل بيع / استبعاد', 'disposal-approved': 'اعتماد بيع / استبعاد', 'disposal-rejected': 'رفض بيع / استبعاد', 'disposal-cancelled': 'إلغاء بيع / استبعاد',
};
const ACTION: Record<string, string> = {
  'auth.login': 'تسجيل دخول', 'auth.login_failed': 'محاولة دخول فاشلة', 'auth.logout': 'تسجيل خروج', 'auth.logout_all': 'خروج من كل الأجهزة', 'auth.account_locked': 'قفل الحساب',
  'auth.password_changed': 'تغيير كلمة السر', 'auth.otp_required': 'طلب رمز التحقق', 'auth.recovery_code_used': 'استخدام رمز استرجاع', 'auth.refresh_reuse_detected': 'إعادة استخدام جلسة (مشبوه)',
  'auth.password_rehashed': 'تحديث تشفير كلمة السر',
  'users.create': 'إضافة مستخدم', 'users.reset_password': 'إعادة تعيين كلمة سر', 'users.doc_actions': 'تعديل صلاحيات المستندات', 'users.update': 'تعديل مستخدم', 'users.deactivate': 'إيقاف مستخدم',
  'attachment.upload': 'رفع مرفق', 'attachment.download': 'تنزيل مرفق', 'attachment.preview': 'معاينة مرفق', 'document.update': 'تعديل بيانات مستند', 'document.trash': 'نقل مستند للسلة', 'document.restore': 'استرجاع مستند من السلة', 'attachment.rejected': 'رفض مرفق',
  'module.cutover': 'نقل موديول للجداول', 'module.cutover.rollback': 'رجوع عن نقل موديول',
  'stock.issue_rejected': 'رفض صرف (رصيد سالب)', 'stock.item_delete_rejected': 'رفض حذف صنف عليه حركات', 'stock.movement_rejected': 'رفض حركة مخزن',
};

/** اسم العملية بالعربي: إضافة/تعديل/حذف للبيانات، والفعل للأحداث، والاسم المعروف للأمان (وإلا الكود) */
export function actionLabel(source: string, action: string): string {
  if (source === 'data') return OP[action] || action;
  if (source === 'event') { const verb = action.split('.').pop() || ''; return VERB[verb] || action; }
  return ACTION[action] || action;
}
export const entityLabel = (e: string | null) => (e ? ENTITY_LABEL[e] || e : '');
