# دليل النشر على سيرفر الشركة — المرحلة 13 (خطة v1.4.5، DEC-0155)

> **الحزمة:** 13.1. **التفاصيل الفنية** (الشهادة، والنسخ، والاستعادة) في `docs/OPERATIONS_SECURITY_BACKUP.md`. الدليل ده بيرتّب الخطوات ويقول **إمتى تتأكد وإزاي**.
> **شرط قبل أي خطوة هنا:** G-5 وG-6 وG-8 نجحوا واتوقّعوا على البروفة (`docs/EXCEPTIONS_TRACKER.md` §أ).
> **مفيش أي سر ولا بيانات حقيقية بتدخل المستودع.** ملف `docker/.env` والشهادات والمفاتيح على السيرفر بس.

## الصورة
```
أجهزة الشركة ──HTTPS 443──▶ nginx ──▶ server ──▶ db (PostgreSQL 16)
                                              └──▶ backup ──▶ BACKUP_DIR (قرص منفصل) ──▶ OFFSITE_DIR (NAS، مشفّر)
```
**فحص الجاهزية** (`tools/ops/preflight.js`) بيقرا بس، ومابيطبعش أي سر، وبيرجع:
- ✅ تمام.
- ⚠️ تنبيه: مايمنعش، بس لازم يتراجع.
- ❌ فشل: **ممنوع تكمّل**.

## 1. تجهيز السيرفر (مسؤول الـ IT)
| # | الخطوة | التأكيد |
|---|---|---|
| 1.1 | Linux بيدعم Docker Engine وCompose v2، بالمواصفات (B-54) | `docker compose version` |
| 1.2 | **IP ثابت** واسم داخلي (مثلًا `erp.company.local`) في الـ DNS أو ملفات hosts | `ping erp.company.local` من جهاز موظف |
| 1.3 | **الفايروول:** 443 و80 من شبكة الشركة بس. SSH من جهاز الإدارة بس. **ممنوع** 5432 و3000 | `ss -tlnp` بعد التشغيل: 80 و443 بس |
| 1.4 | **الساعة:** NTP شغّال، والمنطقة `Africa/Cairo` | `timedatectl` |
| 1.5 | **قرص النسخ المنفصل** متركّب على `BACKUP_DIR`، والـ NAS على `OFFSITE_DIR` (B-66) | فحص الجاهزية [B1]، [B2] |
| 1.6 | UPS متوصّل | — |

## 2. الإعدادات والأسرار
```bash
git clone <المستودع> /srv/erp/app && cd /srv/erp/app
cp docker/.env.example docker/.env && chmod 600 docker/.env
openssl rand -base64 24    # DB_PASSWORD
openssl rand -base64 24    # DB_APP_PASSWORD (مختلف)
openssl rand -base64 48    # JWT_SECRET
openssl rand -hex 32       # TOTP_ENC_KEY (D-0006: إجباري)
```
- `REQUIRE_2FA_ROLES=admin,financeManager` (د-8).
- `ADMIN_INITIAL_PASSWORD`: كلمة مؤقتة (10 حروف على الأقل). **بتتفضّى بعد أول دخول (الخطوة 5).**
- **نسخة من `docker/.env`** عند المسؤول المحدد (B-67)، بعيد عن السيرفر. من غيرها الاستعادة بعد عطل كامل مش هتكمل.

## 3. الشهادة ومفتاح النسخ
```bash
tools/ops/internal-ca.sh /srv/erp/certs erp.company.local erp <IP السيرفر>
node docker/backup/crypt.mjs keygen /srv/erp/backup.key && chmod 600 /srv/erp/backup.key
```
- **انقل `certs/ca/ca.key` أوفلاين وامسحه من السيرفر.** الفحص بينبّه لو لسه موجود ([C5]).
- **نسخة من `backup.key`** أوفلاين عند المسؤول (B-67).
- ثبّت `certs/ca/ca.crt` على أجهزة الشركة (`OPERATIONS_SECURITY_BACKUP.md` §3).

## 4. فحص الجاهزية الأول (قبل التشغيل)
```bash
node tools/ops/preflight.js --env docker/.env
```
**لازم يطلع «✓ جاهز»** قبل ما تكمّل. الفحوص اللي بتعتمد على التشغيل (L1–L5) لسه مش بتتعمل هنا.

## 5. التشغيل وأول دخول
```bash
docker compose -f docker/docker-compose.yml --env-file docker/.env up -d --build
docker compose -f docker/docker-compose.yml ps        # كله running، وmigrate خرج بـ 0
```
1. من جهاز موظف: `https://erp.company.local/app/`. لازم **مفيش تحذير شهادة**.
2. ادخل بـ `admin` وكلمة السر المؤقتة، وغيّرها، وفعّل **التحقق بخطوتين**.
3. فضّي `ADMIN_INITIAL_PASSWORD` في `docker/.env`، وشغّل `docker compose ... up -d server`.

## 6. النسخ الاحتياطي على السيرفر (H-4)
```bash
docker compose -f docker/docker-compose.yml exec backup /opt/backup/backup-full.sh
docker compose -f docker/docker-compose.yml exec backup /opt/backup/restore-test.sh
docker compose -f docker/docker-compose.yml exec -e RESTORE_FROM=offsite backup /opt/backup/restore-test.sh
docker compose -f docker/docker-compose.yml exec backup /opt/backup/check.sh
```
- الأربعة لازم ينجحوا.
- بعد ساعة: جرس الأدمن **مافيهوش** تنبيه نسخ. وفحص الجاهزية [B5] ✅.

## 7. القياس الملزم (E-07) — قبل علامة الإنتاج وقبل أي بيانات حقيقية
- اختبار الحِمل بيكتب بيانات تجريبية، **فبيتعمل على القاعدة وهي لسه فاضية**.
- بعده القاعدة بتتمسح وتتعمل من جديد قبل النقل:
  ```bash
  docker compose ... down -v
  ```
  ده بيمسح الـ volume (بيانات تجريبية بس)، وبعدها ترجع للخطوتين 5 و6. الخطوة 6 بتتعاد عشان أول نسخة كاملة تبقى من القاعدة الجديدة.
- الأمر والأهداف في `PERFORMANCE_REPORT.md`. النتيجة بتتسجّل هناك وفي المتتبّع.

## 8. علامة الإنتاج
```bash
sudo mkdir -p /etc/unified-erp && sudo touch /etc/unified-erp/production
```
- من هنا: **تمرين الاستعادة، واختبار الحِمل، والمطابقة النهائية بيرفضوا يشتغلوا على السيرفر ده.**
- فحص الجاهزية بيتأكد إن العلامة موجودة ([P1]).

## 9. فحص الجاهزية الأخير (H-2)
```bash
node tools/ops/preflight.js --env docker/.env --base https://erp.company.local --json /srv/erp/reports/preflight-$(date +%F).json
```
- **لازم «✓ جاهز»، ومفيش أي ❌.**
- التنبيهات (⚠️) تتراجع واحدة واحدة وتتسجّل في تقرير البوابة.
- الملف الناتج على السيرفر بس، ومافيهوش أي سر.

## 10. بعد كده
- **يوم التشغيل** (النقل النهائي وقفل الديسكتوب): `docs/ops/GO_LIVE_RUNBOOK.md` (الحزمة 13.4).
- **المستخدمين:** الحزمة 13.3.
- **المتابعة الأسبوعية (13.2):** `docs/ops/SUPPORT_AND_ESCALATION.md` §د. كل أسبوع:
  ```bash
  MB_URL=https://erp.company.local MB_TOKEN=<توكن مدير النظام> NODE_EXTRA_CA_CERTS=/srv/erp/certs/ca/ca.crt node tools/ops/weekly-ops-report.js /srv/erp/reports
  ```
  التقرير بيتكتب برّه المستودع. الخروج 1 معناه إن فيه بند محتاج مراجعة.
- **الدعم والتصعيد (H-6):** املا أسامي الجدول (أ) في `SUPPORT_AND_ESCALATION.md` على نسخة الشركة قبل الفتح.

## لو حاجة فشلت
| المشكلة | الحل |
|---|---|
| ❌ في الإعدادات (S*) | صلّح `docker/.env` وأعد الفحص. **ماتشغّلش بقيم افتراضية** |
| ❌ في الشهادة (C*) | أعد `internal-ca.sh` بنفس المجلد (نفس السلطة، فمفيش إعادة تثبيت على الأجهزة) |
| ❌ في النسخ (B*) | راجع تركيب الأقراص والمفتاح، و`check.sh` |
| ⚠️ تدوير اللوجات (K3) | ارجع لـ `docker/docker-compose.yml` من المستودع (`x-logging`): من غيره اللوجات بتملا القرص |
| ❌ منفذ مكشوف (K2) | ارجع لـ `docker/docker-compose.yml` من المستودع. مفيش تعديل محلي عليه |
| ❌ في التشغيل (L*) | `docker compose logs server migrate`. الـ migrations الناقصة معناها إن migrate ماخلصش |
