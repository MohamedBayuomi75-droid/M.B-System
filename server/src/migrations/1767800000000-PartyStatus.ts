import { MigrationInterface, QueryRunner } from 'typeorm';

/** 13م.8ب — إيقاف/أرشفة الأطراف بسبب إلزامي. جدول تاريخ (مفيش حذف)، وصف نشط واحد بس لكل طرف. */
export class PartyStatus1767800000000 implements MigrationInterface {
  name = 'PartyStatus1767800000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "party_deactivations" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "kind" text NOT NULL CHECK ("kind" IN ('supplier','customer','worker','supervisor','driver','employee','project','item')),
      "entity_id" text NOT NULL,
      "reason" text NOT NULL CHECK (length(btrim("reason")) >= 3),
      "deactivated_by" text NOT NULL,
      "deactivated_at" timestamptz NOT NULL DEFAULT now(),
      "reactivated_by" text,
      "reactivated_at" timestamptz,
      "reactivate_reason" text CHECK ("reactivate_reason" IS NULL OR length(btrim("reactivate_reason")) >= 3)
    )`);
    await q.query(`CREATE UNIQUE INDEX "ux_party_deactivations_active" ON "party_deactivations" ("kind", "entity_id") WHERE "reactivated_at" IS NULL`);
    await q.query(`CREATE INDEX "ix_party_deactivations_entity" ON "party_deactivations" ("kind", "entity_id")`);
  }
  async down(q: QueryRunner): Promise<void> { await q.query(`DROP TABLE "party_deactivations"`); }
}
