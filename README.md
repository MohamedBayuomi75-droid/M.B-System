# النظام الموحد (Unified System)

نظام ERP لشركة مقاولات عامة — **ويب فقط**: سيرفر NestJS + PostgreSQL، وواجهة Angular على `/app/`.

## تشغيل التطوير اليومي (3 أوامر من جذر المشروع)

```bash
docker compose up -d db
```

```bash
npm run backend
```

```bash
npm run frontend
```

1. **`docker compose up -d db`** — قاعدة PostgreSQL للتطوير على المنفذ `55432` (من `docker-compose.yml` في الجذر؛ بيانات اختبار مصطنعة بس. ملف الإنتاج منفصل: `docker/docker-compose.yml`).
2. **`npm run backend`** — السيرفر (NestJS) على المنفذ `3000`. بيقرا `server/.env`.
3. **`npm run frontend`** — خادم Angular على `http://localhost:4200/app/`، وبيحوّل `/api` للسيرفر على `3000` (`frontend/proxy.conf.json`).

**أول مرة بس:** انسخ إعدادات التطوير الجاهزة (الملف `server/.env` مش بيترفع للمستودع):

```bash
cp server/.env.example server/.env
npm --prefix server ci && npm --prefix frontend ci
```

الدخول: المستخدم `admin` وكلمة المرور `Admin@12345` (من `ADMIN_INITIAL_PASSWORD`)، وبتتغيّر إجباري أول دخول.
لو عايز موافقات تشتغل لمستخدم واحد: `node tools/ops/dev-seed-approvals.js`.

## الهيكل

```
server/      NestJS + TypeORM + PostgreSQL (الـ API، القواعد المالية، الترحيلات، الاختبارات)
frontend/    Angular (الواجهة على /app/)
docker/      ملفات النشر والإنتاج (Nginx، النسخ الاحتياطي، compose الإنتاج)
tests-web/   اختبارات المتصفح (Playwright) فوق سيرفر حقيقي وقاعدة مؤقتة
tools/       أدوات التشغيل (ops) والأمان وتوليد الكتالوج
docs/        التصميم والقرارات والتشغيل
```

## الاختبارات

```bash
npm --prefix server run lint && npm --prefix server run build
npm --prefix server test                 # كل اختبارات السيرفر (unit + e2e فوق PostgreSQL على 55432)
npm --prefix frontend run build && node tests-web/app-e2e.js   # مثال لاختبار متصفح
```

اختبارات المتصفح بتبني سيرفر حقيقي على قاعدة مؤقتة (`unified_ui_*`) وبتمسحها بعد التشغيل. **ممنوع أي بيانات حقيقية في المستودع.**

## قواعد ثابتة
- الأموال: 6 خانات عشرية (HALF_UP) عبر `Money` و`@IsMoneyString()` — ممنوع `Number`/`parseFloat` في الحسابات المالية.
- الصلاحيات من السيرفر (403 قبل 400)، والمعتمد ≠ المرحَّل، والمستندات المرحَّلة لا تتعدّل (عكس بدل تعديل).
- الترقيم بلا فجوات، ومنع الرصيد السالب، وسجل التدقيق مقاوم للعبث.

التفاصيل: `docs/ARCHITECTURE.md` · `docs/POST_LEGACY_BACKLOG.md` · `docs/DR_DRILL_RUNBOOK.md`.
