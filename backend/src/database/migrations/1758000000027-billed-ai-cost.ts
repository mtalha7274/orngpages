import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PRICING-UPDATED-PLAN Z12.5: `ai_usages.costUsd` becomes what the call cost (the provider's billed cost when it
 * reported one); our catalog estimate moves to `estimatedUsd`. Past rows are corrected the same way, and each run's
 * `costUsd` (the sum of its agent steps) by the same difference. `generationId` is the provider's id for the call.
 */
export class BilledAiCost1758000000027 implements MigrationInterface {
  name = 'BilledAiCost1758000000027';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai_usages" ADD "estimatedUsd" numeric(10,6)`);
    await queryRunner.query(`ALTER TABLE "ai_usages" ADD "generationId" text`);
    await queryRunner.query(
      `UPDATE "agent_runs" r SET "costUsd" = r."costUsd" + d.delta
         FROM (SELECT "runId", SUM("billedUsd" - "costUsd") AS delta FROM "ai_usages"
                WHERE purpose = 'chat' AND "billedUsd" IS NOT NULL AND "runId" IS NOT NULL GROUP BY "runId") d
        WHERE r.id = d."runId"`,
    );
    await queryRunner.query(`UPDATE "ai_usages" SET "estimatedUsd" = "costUsd"`);
    await queryRunner.query(
      `UPDATE "ai_usages" SET "costUsd" = "billedUsd" WHERE "billedUsd" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "agent_runs" r SET "costUsd" = r."costUsd" - d.delta
         FROM (SELECT "runId", SUM("costUsd" - "estimatedUsd") AS delta FROM "ai_usages"
                WHERE purpose = 'chat' AND "estimatedUsd" IS NOT NULL AND "runId" IS NOT NULL GROUP BY "runId") d
        WHERE r.id = d."runId"`,
    );
    await queryRunner.query(
      `UPDATE "ai_usages" SET "costUsd" = "estimatedUsd" WHERE "estimatedUsd" IS NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "ai_usages" DROP COLUMN "generationId"`);
    await queryRunner.query(`ALTER TABLE "ai_usages" DROP COLUMN "estimatedUsd"`);
  }
}
