import { MigrationInterface, QueryRunner } from 'typeorm';

/** مفاتيح حسابات الأصول وخطابات الضمان في الدليل القايم (نفس مفاتيح coa-template) */
const KEYS: [string, string][] = [
  ['1111', 'asset.buildings'], ['1112', 'asset.equipment'], ['1113', 'asset.vehicles'], ['1114', 'asset.furniture'], ['1115', 'asset.tools'],
  ['1121', 'asset.accum_buildings'], ['1122', 'asset.accum_equipment'], ['1123', 'asset.accum_vehicles'], ['1124', 'asset.accum_furniture'], ['1125', 'asset.accum_tools'],
  ['1251', 'guarantees.tender'], ['4211', 'income.asset_sale'], ['4213', 'income.misc'], ['4216', 'income.compensation'],
  ['5136', 'cost.depreciation'], ['5161', 'cost.guarantee_fees'], ['6311', 'expense.depreciation'], ['6511', 'expense.asset_loss'], ['6512', 'expense.penalties'],
];
const AMT = 'numeric(20,6) NOT NULL DEFAULT 0';
const DOC = `"rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" uuid, "approved_by" uuid, "approved_at" timestamptz, "reject_reason" text, "cancel_reason" text`;

/**
 * الدفعة 5: الأصول الثابتة (البطاقة، وتشغيل الإهلاك، والبيع/الاستبعاد)، وحركات خطابات الضمان المالية، والخطابات الواردة.
 * إضافات بس: مفيش حذف ولا تعديل لأي سجل قايم، ومفيش أي نسبة إهلاك جاهزة.
 */
export class FixedAssetsGuarantees1770600000000 implements MigrationInterface {
  name = 'FixedAssetsGuarantees1770600000000';
  async up(q: QueryRunner): Promise<void> {
    await this.accounts(q);
    await q.query(`CREATE TABLE "fixed_assets" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE, "name" text NOT NULL,
      "category" text NOT NULL CHECK ("category" IN ('buildings', 'equipment', 'vehicles', 'furniture', 'tools')),
      "acquire_date" date NOT NULL, "cost" numeric(20,6) NOT NULL CHECK ("cost" > 0), "salvage" ${AMT},
      "life_months" int CHECK ("life_months" BETWEEN 1 AND 1200), "annual_rate" numeric(9,6) CHECK ("annual_rate" > 0 AND "annual_rate" <= 100),
      "depreciation_from" text NOT NULL CHECK ("depreciation_from" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'), "opening_accumulated" ${AMT},
      "cost_center_id" text NOT NULL REFERENCES "cost_centers"("id"), "project_id" text, "equipment_id" text,
      "fund" text NOT NULL CHECK ("fund" IN ('treasury', 'credit', 'opening')), "treasury_id" text, "supplier_id" text, "reference" text, "notes" text,
      "status" text NOT NULL DEFAULT 'بانتظار الاعتماد' CHECK ("status" IN ('بانتظار الاعتماد', 'نشط', 'مرفوض', 'مستبعد', 'مباع', 'ملغي')), ${DOC},
      CONSTRAINT "ck_fixed_assets_method" CHECK ("life_months" IS NULL OR "annual_rate" IS NULL),
      CONSTRAINT "ck_fixed_assets_values" CHECK ("salvage" >= 0 AND "opening_accumulated" >= 0 AND "salvage" + "opening_accumulated" <= "cost"),
      CONSTRAINT "ck_fixed_assets_fund" CHECK (("fund" = 'credit') = ("supplier_id" IS NOT NULL) AND ("fund" = 'treasury' OR "treasury_id" IS NULL) AND ("fund" = 'opening' OR "opening_accumulated" = 0)))`);
    // المعدة الواحدة على بطاقة أصل واحدة شغّالة
    await q.query(`CREATE UNIQUE INDEX "uq_fixed_assets_equipment" ON "fixed_assets" ("equipment_id") WHERE "equipment_id" IS NOT NULL AND "status" IN ('بانتظار الاعتماد', 'نشط')`);
    await q.query(`CREATE TABLE "depreciation_runs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE, "month" text NOT NULL CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'), "run_date" date NOT NULL,
      "total" numeric(20,6) NOT NULL CHECK ("total" > 0), "notes" text,
      "status" text NOT NULL DEFAULT 'بانتظار الاعتماد' CHECK ("status" IN ('بانتظار الاعتماد', 'معتمد', 'مرفوض', 'ملغي')), ${DOC})`);
    await q.query(`CREATE TABLE "depreciation_lines" (
      "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, "run_id" uuid NOT NULL REFERENCES "depreciation_runs"("id"), "asset_id" uuid NOT NULL REFERENCES "fixed_assets"("id"),
      "month" text NOT NULL, "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0), "category" text NOT NULL, "side" text NOT NULL CHECK ("side" IN ('ops', 'admin')),
      "cost_center_id" text NOT NULL REFERENCES "cost_centers"("id"), "project_id" text, "live" boolean NOT NULL DEFAULT true)`);
    // نفس الشهر لنفس الأصل مرة واحدة بس
    await q.query(`CREATE UNIQUE INDEX "uq_depreciation_lines_month" ON "depreciation_lines" ("asset_id", "month") WHERE "live"`);
    await q.query(`CREATE INDEX "ix_depreciation_lines_run" ON "depreciation_lines" ("run_id")`);
    await q.query(`CREATE TABLE "fixed_asset_disposals" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE, "asset_id" uuid NOT NULL REFERENCES "fixed_assets"("id"), "kind" text NOT NULL CHECK ("kind" IN ('بيع', 'استبعاد')),
      "disposal_date" date NOT NULL, "proceeds" ${AMT} CHECK ("proceeds" >= 0), "treasury_id" text, "buyer" text, "reason" text,
      "cost" numeric(20,6) NOT NULL, "accumulated" numeric(20,6) NOT NULL,
      "status" text NOT NULL DEFAULT 'بانتظار الاعتماد' CHECK ("status" IN ('بانتظار الاعتماد', 'معتمد', 'مرفوض', 'ملغي')), ${DOC})`);
    await q.query(`CREATE UNIQUE INDEX "uq_fixed_asset_disposals_live" ON "fixed_asset_disposals" ("asset_id") WHERE "status" IN ('بانتظار الاعتماد', 'معتمد')`);

    await q.query(`ALTER TABLE "client_guarantees" ADD COLUMN "cover_amount" ${AMT}, ADD COLUMN "cover_pct" numeric(9,6), ADD COLUMN "commission" ${AMT}, ADD COLUMN "cover_held" ${AMT},
      ADD COLUMN "fund" text NOT NULL DEFAULT 'none' CHECK ("fund" IN ('none', 'treasury', 'opening')), ADD COLUMN "treasury_id" text, ADD COLUMN "tender_name" text`);
    await q.query(`ALTER TABLE "client_guarantees" DROP CONSTRAINT "client_guarantees_status_check"`);
    await q.query(`ALTER TABLE "client_guarantees" ADD CONSTRAINT "client_guarantees_status_check" CHECK ("status" IN ('بانتظار الاعتماد','ساري','قيد التجديد','محرَّر','مصادَر','ملغي'))`);
    await q.query(`CREATE TABLE "received_guarantees" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE, "party_type" text NOT NULL CHECK ("party_type" IN ('subcontractor', 'supplier')), "party_id" text NOT NULL, "project_id" text,
      "type" text NOT NULL CHECK ("type" IN ('ضمان نهائي / حسن تنفيذ', 'ضمان دفعة مقدمة', 'ضمان ابتدائي', 'ضمان أعمال صيانة', 'أخرى')), "letter_no" text, "bank" text,
      "amount" numeric(20,6) NOT NULL CHECK ("amount" > 0), "issue_date" date NOT NULL, "expiry_date" date, "notes" text,
      "status" text NOT NULL DEFAULT 'ساري' CHECK ("status" IN ('ساري', 'مردود', 'مسيَّل', 'ملغي')), "closed_date" date, "closed_note" text, "cancel_reason" text,
      "rev" int NOT NULL DEFAULT 1, "created_by" uuid NOT NULL, "created_at" timestamptz NOT NULL DEFAULT now(), "updated_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE "guarantee_events" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "code" text NOT NULL UNIQUE, "guarantee_id" uuid REFERENCES "client_guarantees"("id"), "received_id" uuid REFERENCES "received_guarantees"("id"),
      "kind" text NOT NULL CHECK ("kind" IN ('issue', 'renew', 'release', 'seize', 'liquidate')), "event_date" date NOT NULL,
      "cover" ${AMT}, "commission" ${AMT}, "extra" ${AMT}, "treasury_id" text, "tender" boolean NOT NULL DEFAULT false, "account_key" text, "project_id" text,
      "new_expiry" date, "letter_no" text, "note" text, "prev" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "status" text NOT NULL DEFAULT 'بانتظار الاعتماد' CHECK ("status" IN ('بانتظار الاعتماد', 'معتمد', 'مرفوض', 'ملغي')), ${DOC},
      CONSTRAINT "ck_guarantee_events_owner" CHECK (("guarantee_id" IS NULL) <> ("received_id" IS NULL)),
      CONSTRAINT "ck_guarantee_events_amounts" CHECK ("cover" >= 0 AND "commission" >= 0 AND "extra" >= 0 AND "cover" + "commission" + "extra" > 0))`);
    await q.query(`CREATE INDEX "ix_guarantee_events_owner" ON "guarantee_events" ((coalesce("guarantee_id", "received_id")))`);
    // حركة مالية واحدة منتظرة الاعتماد لكل خطاب
    await q.query(`CREATE UNIQUE INDEX "uq_guarantee_events_pending" ON "guarantee_events" ((coalesce("guarantee_id", "received_id"))) WHERE "status" = 'بانتظار الاعتماد'`);
  }
  /** المفتاح بيتحط على الكود الأصلي بس، وحساب «دائنو شراء أصول ثابتة» بيتضاف لو كوده فاضي. آمن يتكرر */
  async accounts(q: QueryRunner): Promise<void> {
    await q.query(`INSERT INTO "gl_accounts" ("id", "code", "name", "parent_id", "level", "type", "system_key", "created_by")
      SELECT gen_random_uuid()::text, '2216', 'دائنو شراء أصول ثابتة', p."id", p."level" + 1, p."type", 'ap.assets', p."created_by" FROM "gl_accounts" p
      WHERE p."code" = '221' AND NOT EXISTS (SELECT 1 FROM "gl_accounts" a WHERE a."code" = '2216' OR a."system_key" = 'ap.assets')`);
    for (const [code, key] of KEYS)
      await q.query(`UPDATE "gl_accounts" SET "system_key" = $2, "row_version" = "row_version" + 1 WHERE "code" = $1 AND "system_key" IS NULL AND NOT EXISTS (SELECT 1 FROM "gl_accounts" WHERE "system_key" = $2)`, [code, key]);
  }
  async down(q: QueryRunner): Promise<void> {
    for (const t of ['guarantee_events', 'received_guarantees', 'fixed_asset_disposals', 'depreciation_lines', 'depreciation_runs', 'fixed_assets']) await q.query(`DROP TABLE "${t}"`);
    await q.query(`ALTER TABLE "client_guarantees" DROP CONSTRAINT "client_guarantees_status_check"`);
    await q.query(`ALTER TABLE "client_guarantees" ADD CONSTRAINT "client_guarantees_status_check" CHECK ("status" IN ('ساري','قيد التجديد','محرَّر','مصادَر','ملغي'))`);
    await q.query(`ALTER TABLE "client_guarantees" DROP COLUMN "cover_amount", DROP COLUMN "cover_pct", DROP COLUMN "commission", DROP COLUMN "cover_held", DROP COLUMN "fund", DROP COLUMN "treasury_id", DROP COLUMN "tender_name"`);
  }
}
