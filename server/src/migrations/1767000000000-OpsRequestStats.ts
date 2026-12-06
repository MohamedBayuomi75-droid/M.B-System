import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 13.2 (DEC-0155 د-7): إحصائيات الطلبات بالساعة للتقرير الأسبوعي — مسار الـ API كقالب (من غير أي معرّف ولا قيمة)،
 * والعدد، والأخطاء، وتوزيع زمن الرد على 7 خانات (≤100، ≤250، ≤500، ≤1000، ≤2000، ≤5000، أكتر) عشان p95 يتحسب من غير ما نخزّن كل طلب.
 */
export class OpsRequestStats1767000000000 implements MigrationInterface {
  name = 'OpsRequestStats1767000000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "ops_request_stats" (
      "hour" timestamptz NOT NULL,
      "method" text NOT NULL,
      "route" text NOT NULL,
      "requests" int NOT NULL DEFAULT 0,
      "client_errors" int NOT NULL DEFAULT 0,
      "server_errors" int NOT NULL DEFAULT 0,
      "total_ms" bigint NOT NULL DEFAULT 0,
      "b0" int NOT NULL DEFAULT 0, "b1" int NOT NULL DEFAULT 0, "b2" int NOT NULL DEFAULT 0, "b3" int NOT NULL DEFAULT 0,
      "b4" int NOT NULL DEFAULT 0, "b5" int NOT NULL DEFAULT 0, "b6" int NOT NULL DEFAULT 0,
      PRIMARY KEY ("hour", "method", "route"))`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "ops_request_stats"`);
  }
}
