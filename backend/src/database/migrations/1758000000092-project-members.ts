import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * TEAMS-PLAN TM2: the people a project is shared with, and invites waiting for an answer. Hosted only; a self-hosted
 * database has the empty tables (the core keeps one migration history, OPEN-SOURCE-PLAN).
 */
export class ProjectMembers1758000000092 implements MigrationInterface {
  name = 'ProjectMembers1758000000092';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`CREATE TABLE project_members (
      id uuid PRIMARY KEY,
      "projectId" uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role text NOT NULL CHECK (role IN ('DEVELOPER', 'EDITOR')),
      "canPublish" boolean NOT NULL,
      "canSeeCustomers" boolean NOT NULL,
      "canDomains" boolean NOT NULL,
      "monthlyCreditLimitMicros" bigint CHECK ("monthlyCreditLimitMicros" IS NULL OR "monthlyCreditLimitMicros" >= 0),
      "invitedBy" uuid REFERENCES users(id) ON DELETE SET NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX project_member_unique ON project_members ("projectId", "userId")`,
    );
    await runner.query(`CREATE INDEX "IDX_project_members_user" ON project_members ("userId")`);
    await runner.query(`CREATE TABLE project_member_invites (
      id uuid PRIMARY KEY,
      "projectId" uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      email text NOT NULL CHECK (email = lower(email)),
      role text NOT NULL CHECK (role IN ('DEVELOPER', 'EDITOR')),
      "canPublish" boolean NOT NULL,
      "canSeeCustomers" boolean NOT NULL,
      "canDomains" boolean NOT NULL,
      "invitedBy" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      "tokenHash" text NOT NULL UNIQUE,
      "expiresAt" timestamptz NOT NULL,
      "lastSentAt" timestamptz NOT NULL,
      "sentAt" timestamptz,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX project_member_invite_email ON project_member_invites ("projectId", email)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE project_member_invites');
    await runner.query('DROP TABLE project_members');
  }
}
