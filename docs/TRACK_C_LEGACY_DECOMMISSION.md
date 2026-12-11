# Track C — إزالة الواجهة القديمة بالكامل (ويب فقط)

**الحالة:** اتنفّذ. المستودع دلوقتي `server/` + `frontend/` + `docker/` (+ `tests-web/` و`tools/` و`docs/`).

## اللي اتشال
- تطبيق سطح المكتب: `main.js`، `preload.js`، `src/` (Electron)، `build/`، `icon.*`، تبعيات electron وإعدادات `electron-builder`.
- الواجهة القديمة: `renderer/`، `web/` (عميل المزامنة القديم)، `vendor/` (xlsx اتنقل لـ `frontend/public/vendor/`).
- طبقة التوجيه المزدوج: `server/src/legacy-ui.ts` (`/legacy/*`)، و`target: 'legacy'` وكل 26 سطر «الشاشة الكاملة» في `page-routes.ts`، و`legacyUrl`/`legacyRedirect`، وزر «الواجهة الحالية».
- كل روابط/أزرار «الشاشة الكاملة» في صفحات `/app/` (52 رابط: تصدير، حذف، مرفقات، كشف حساب، طباعة…).
- اختبارات القديم فقط: `tests-merge/` (phase*.js و run-all)، `tests-desktop/`، `tools/test-security.js`، `tools/check-structure.js`، `web-e2e.js`، واختبارات «= legacy» (`workers-layout`، `workers-form`، `people-layout`، `employees-layout`).
- أدوات مولِّدة من القديم: `tools/discovery/*` (ما عدا `capture-app.js` و`visual-compare.js`)، `tools/audit/*`، `tools/merge/*`، `tools/ui/build-legacy-skin.js`، `tools/web/build-web.js` و`inventory.js`، و`tools/formulas/{compare,legacy-runner,fixture}.js`، والمستندات المولّدة منها في `docs/discovery` و`docs/web`.

## اللي اتغيّر
- `/` بيحوّل لـ `/app/` (في `server/src/app-ui.ts`)، و`/legacy/*` رجع 404.
- `tests-web/lib/harness.js` و`lib.js`: بديل `tests-merge/harness` — سيرفر حقيقي + قاعدة مؤقتة + دخول admin + زرع بيانات الاختبار عبر `/api/sync` (من غير أي صفحة قديمة).
- `architecture.spec.ts`: اختبارات «ويب فقط» (مفيش مجلدات قديمة، ولا روابط `/legacy/`، وكل مسار صفحة Angular، وإعدادات التشغيل اليومي).
- CI: اتشالت مهام `ui-file` و`ui-web` و`ui-cutover` وخطوات البنية والديسكتوب و`build-web` والـ discovery؛ بقى `browser` مصفوفة `web-app-security` بس. الـ baseline البصري بقى `/app/` فقط (`docs/discovery/app-baseline-ci`، ومحفّزه `REQUEST` جواه).
- الشعار (`logo.png`) وملف `xlsx` اتنقلوا لـ `frontend/public`.

## تشغيل التطوير اليومي
راجع أعلى `README.md`: `docker compose up -d db` ← `npm run backend` ← `npm run frontend`.

## اللي اتأجّل (بعد الإزالة) — راجع `docs/POST_LEGACY_BACKLOG.md`
- تصدير Excel/CSV وPDF وطباعة الكشوف من صفحات كانت بتفتح «الشاشة الكاملة» (العمال، المشرفين، المستحقات، اليوميات، المعدات، الإجازات، التكاليف، المشاريع، فواتير/دفعات الموردين، إشعارات الخصم PDF).
- مرفقات (مسح ضوئي/كاميرا) لفواتير ودفعات الموردين من داخل النافذة.
- حذف نهائي من الواجهة لسجلات كانت بتتحذف من الشاشة الكاملة (السيرفر لسه بيدعم الحذف المسموح بصلاحياته).
- تحذير تسليم المشروع (محضر الاستلام الابتدائي بملاحظات مفتوحة) كان في خطوات مسار المشروع القديم.
- حركات التسلسل: «مسار المشروع» (الخطوات والمناقصة).
