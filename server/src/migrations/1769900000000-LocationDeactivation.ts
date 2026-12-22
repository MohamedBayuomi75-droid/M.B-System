import { MigrationInterface, QueryRunner } from 'typeorm';

/** إيقاف المخزن الفاضي اللي ليه تاريخ: نوع «location» في جدول الإيقاف. تعديل القيد بس — مفيش أي بيانات بتتلمس */
export class LocationDeactivation1769900000000 implements MigrationInterface {
  private async kinds(q: QueryRunner, list: string) {
    await q.query(`ALTER TABLE "party_deactivations" DROP CONSTRAINT "party_deactivations_kind_check"`);
    await q.query(`ALTER TABLE "party_deactivations" ADD CONSTRAINT "party_deactivations_kind_check" CHECK ("kind" IN (${list}))`);
  }
  async up(q: QueryRunner): Promise<void> { await this.kinds(q, `'supplier','customer','worker','supervisor','driver','employee','project','item','location'`); }
  async down(q: QueryRunner): Promise<void> { await this.kinds(q, `'supplier','customer','worker','supervisor','driver','employee','project','item'`); }
}
