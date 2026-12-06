<!-- متولّد بـ node tools/ui/role-guides.js — ماتعدّلش هنا، عدّل GUIDES في السكربت -->
# أدلة الأدوار (التدريب)

> خطة v1.4.5، المرحلة 12، الحزمة 12.8 (د-8). **دليل مختصر لكل دور، بالصور، من بيانات تجريبية.**
> الأدوار بتوع العملاء (`clientsSales`، و`clientsAccounts`، و`clientsProjects`) شاشاتهم لسه في الواجهة القديمة، والموديول ده استثناء (DEC-0120).

| الدور | الدليل | عدد الخطوات |
|---|---|---|
| مدير النظام (`admin`) | [admin.md](admin.md) | 4 |
| الموارد البشرية (`hr`) | [hr.md](hr.md) | 4 |
| الرواتب والمستحقات (`payroll`) | [payroll.md](payroll.md) | 3 |
| أمين المخازن (`warehouse`) | [warehouse.md](warehouse.md) | 3 |
| محاسب دفتر الموردين (`ledgerAccountant`) | [ledgerAccountant.md](ledgerAccountant.md) | 5 |
| مدير المشروع (`projectManager`) | [projectManager.md](projectManager.md) | 4 |
| السلامة والجودة (`safetyQuality`) | [safetyQuality.md](safetyQuality.md) | 3 |
| محاسب المحاسبة العامة (`glAccountant`) | [glAccountant.md](glAccountant.md) | 4 |
| المدير المالي (`financeManager`) | [financeManager.md](financeManager.md) | 4 |
| عرض فقط (`viewer`) | [viewer.md](viewer.md) | 2 |

**التحديث:** `node tools/ui/role-guides.js` (محتاج build للسيرفر والواجهة الجديدة + PostgreSQL للاختبار). السكربت بيقف لو أي دور مالوش صلاحية على شاشة في دليله.
