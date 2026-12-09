import { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds ownership invitations and the signup destination read by the updated authentication model.
 * Apply before starting the new backend; deployment checklist: next-deployment.md (repo root). */
export class ProjectTransfers1758000000041 implements MigrationInterface {
  name = 'ProjectTransfers1758000000041';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE users ADD "signupReturnTo" text`);
    await runner.query(`CREATE TABLE project_transfers (
      id uuid PRIMARY KEY, "projectId" uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      "senderId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      "recipientEmail" text NOT NULL, "tokenHash" text NOT NULL UNIQUE,
      "expiresAt" timestamptz NOT NULL, "lastAttemptAt" timestamptz NOT NULL,
      "sentAt" timestamptz, "closedAt" timestamptz, "acceptedBy" uuid,
      "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX project_transfer_pending ON project_transfers ("projectId") WHERE "closedAt" IS NULL`,
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE project_transfers');
    await runner.query('ALTER TABLE users DROP COLUMN "signupReturnTo"');
  }
}
