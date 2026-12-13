# M.B-System — قواعد العمل الثابتة (Claude Code)

نظام ERP لشركة مقاولات عامة (ويب فقط): `server/` (NestJS + TypeORM + PostgreSQL 16)، `frontend/` (Angular zoneless، سكين `.lx` legacy)، `docker/`، `tests-web/` (Playwright)، `tools/`، `docs/`. الرد على المستخدم بالعربي المصري. السياق الحالي في `docs/HANDOFF.md`.

## الفروع والرفع
- الشغل والرفع اليومي على فرع **`dev` فقط**. اتأكد `git branch --show-current` = `dev` قبل أي commit أو push.
- ممنوع تعديل `main` / `claude/Main-M.B-System` أو الدمج فيهم أو حذف الفروع القديمة أو مسح التاريخ **إلا بموافقة صريحة**. الـ PR المفتوح يفضل مفتوح، ومفيش PR من غير طلب.
- الـ commit والـ push خطوتين منفصلتين. ماتبعتش commit فاضي عشان تشغّل CI. ماتحطش اسم موديل في رسائل الـ commit.
- ماترفعش وفي CI شغّال على نفس الفرع، ولا قبل ما الاختبارات المرتبطة تنجح.

## القواعد الحمراء (ما تتغيرش من غير موافقة)
- **الفلوس:** 6 خانات عشرية `HALF_UP` في التخزين والحساب (`Money` / `@IsMoneyString()`). ممنوع `Number`/`parseFloat` في حساب مالي. عرض الأرصدة بخانتين عرض بس (إعداد `moneyDecimals`، وزرار «مبالغ مختصرة» اختياري)، والتخزين يفضل 6.
- **السيرفر هو مصدر الحقيقة:** الصلاحيات بتتفرض على السيرفر، وأي فلترة في الواجهة تجميلية بس.
- **403 قبل 400/404** في كل endpoint.
- معتمد ≠ مرحَّل. المستند المرحَّل ثابت، وتصحيحه بقيد عكسي. ترقيم من غير فجوات (NO_GAPS)، ومفيش ترحيل مكرر، وسجل التدقيق مقاوم للعبث.
- **ممنوع الحذف النهائي** للسجلات التاريخية والأرشيف: سلة واسترجاع بس. ممنوع الحذف الجماعي.
- ممنوع إيقاف منع المخزون السالب. ممنوع أي نسبة ضريبة/استقطاع/دمغة من غير مراجعة موثّقة.
- ممنوع بيانات حقيقية في المستودع (بيانات صناعية بس). ممنوع أي migration أو كتابة على الإنتاج أو بياناته التاريخية من غير موافقة.
- **الشكل:** `skin: 'legacy'` يفضل. `legacy-skin.css` **مولَّد** (`tools/ui/build-legacy-skin.js`) فماتعدّلوش بإيدك؛ إصلاحات الـ CSS في `frontend/src/styles.scss`.
- ملفات محمية (ماتلمسهاش من غير موافقة): الـ migrations، `README.md`، `architecture.spec.ts`، `policy.spec.ts`. `docs/api/openapi.json` بيتغيّر بالتوليد بس: `UPDATE_OPENAPI=1`.
- `.gitignore` لازم يفضل حامي `.env` و`.env.*` (ماعدا `*.example`) و`.claude/skills/`. ماتطبعش أسرار.

## الشغل المحلي على الجهاز
- شغّل محلياً **`lint` و`build` والاختبارات المرتبطة بالتعديل بس**: `cd server && npm run lint && npm run build`، `npx jest --config jest.config.js --runInBand --forceExit <spec>`، وفي الواجهة `npm test -- --watch=false` و`npx ng build`، واختبارات المتصفح المتأثرة (`node tests-web/X-e2e.js`).
- **الـ full suite الكامل (~10 دقايق) يتشغّل على GitHub CI بعد الرفع على `dev`** عشان الجهاز مايبطّأش. استثناء: لو كود السيرفر اتغيّر والمستخدم طلب تشغيله محلياً.
- **حماية بيانات التشغيل المحلية:** ممنوع تشغيل اختبارات E2E على قاعدة البيانات المحلية الأساسية. اتأكد من `DATABASE_URL`/الـ env قبل أي تشغيل، وإن الاختبارات بتستخدم **قاعدة اختبار منفصلة** (مثلاً بورت 55432 المؤقت في الجلسة السحابية)، ومتشغّلش حاجة تمسح أو تعدّل داتا الشغل.
- اختبارات المتصفح محتاجة بناء السيرفر والواجهة (`server/dist` و`frontend/dist`) وقاعدة شغّالة. `pkill -f "server/dist/main.js"` قبل كل تشغيل.
- لو غيّرت endpoints أو قايمة الصفحات: جدّد OpenAPI (`UPDATE_OPENAPI=1 ... test/openapi.e2e-spec.ts`)، وخريطة الـ collections من `docs/web/collections-map.json` ثم `npm run gen:collections`.
- أي تغيير بيغيّر الشكل: ضيف سطر في `docs/discovery/app-baseline-ci/REQUEST` وارفع على `dev` عشان البوت يجدّد البصمة (بعدها `git pull --ff-only` وارفع commit توثيق حقيقي، لأن commits البوت ما بتشغّلش CI).

## ملاحظات معروفة
- **`COOKIE_SECURE=false` في `server/.env` المحلي** بيأثّر على `auth.e2e-spec.ts` (بيتوقع كوكي Secure). شغّل الاختبارات بـ `COOKIE_SECURE=true` (زي الـ CI) أو صلّح القيمة قبل ما تحكم إن الاختبار فاشل.
- **`integrity-concurrency.e2e-spec.ts`** ممكن يفشل بـ timeout تحت الحمل (وقت الـ suite الكامل). بينجح لما يتشغّل لوحده (7/7)، فماتعتبرش ده عطل.
- `field-items-e2e.js` وغيره: استنى ظهور العنصر المطلوب (`waitForSelector`) بدل `waitForTimeout` ثابت.
