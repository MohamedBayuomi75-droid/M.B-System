import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * المطابقة البنكية: السطر اللي اتلقى في كشف البنك، ورصيد الكشف اللي اتكتب.
 * جدولين جداد بس بيشاوروا على سطور القيود، ومفيش أي عمود أو قيمة بتتغيّر في القيود نفسها.
 * فك المطابقة بيقفل السجل بتاريخه وصاحبه ومابيمسحوش، والرصيد الجديد سجل جديد.
 */
export class BankReconciliation1771200000000 implements MigrationInterface {
  name = 'BankReconciliation1771200000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "bank_line_matches" (
      "id" bigserial PRIMARY KEY,
      "line_id" bigint NOT NULL REFERENCES "gl_journal_lines"("id"),
      "treasury_id" text NOT NULL REFERENCES "treasuries"("id"),
      "matched_by" uuid NOT NULL, "matched_at" timestamptz NOT NULL DEFAULT now(),
      "unmatched_by" uuid, "unmatched_at" timestamptz,
      CHECK (("unmatched_by" IS NULL) = ("unmatched_at" IS NULL)))`);
    await q.query(`CREATE UNIQUE INDEX "uq_bank_line_matches_open" ON "bank_line_matches" ("line_id") WHERE "unmatched_at" IS NULL`);
    await q.query(`CREATE INDEX "ix_bank_line_matches_treasury" ON "bank_line_matches" ("treasury_id")`);
    await q.query(`CREATE TABLE "bank_statement_balances" (
      "id" bigserial PRIMARY KEY,
      "treasury_id" text NOT NULL REFERENCES "treasuries"("id"),
      "statement_date" date NOT NULL,
      "balance" numeric(20,6) NOT NULL,
      "saved_by" uuid NOT NULL, "saved_at" timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE INDEX "ix_bank_statement_balances_day" ON "bank_statement_balances" ("treasury_id", "statement_date", "id")`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "bank_statement_balances"`);
    await q.query(`DROP TABLE "bank_line_matches"`);
  }
}
