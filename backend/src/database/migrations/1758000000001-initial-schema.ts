import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1758000000001 implements MigrationInterface {
  name = 'InitialSchema1758000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "users" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "email" citext NOT NULL, "passwordHash" character varying NOT NULL, "name" text, "emailVerifiedAt" TIMESTAMP WITH TIME ZONE, "stripeCustomerId" text, CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_97672ac88f789774dd47f7c8be" ON "users"  ("email") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_ac93ff9e08de69839bde009193" ON "users"  ("stripeCustomerId") WHERE "stripeCustomerId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."projects_status_enum" AS ENUM('DRAFT', 'PUBLISHED', 'UNPUBLISHED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "projects" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "userId" uuid NOT NULL, "name" character varying NOT NULL, "slug" character varying NOT NULL, "businessType" text, "intakeAnswers" jsonb NOT NULL DEFAULT '{}', "intakeCompletedAt" TIMESTAMP WITH TIME ZONE, "templateId" uuid, "theme" jsonb NOT NULL, "siteSettings" jsonb NOT NULL, "seo" jsonb NOT NULL DEFAULT '{}', "contentVersion" integer NOT NULL DEFAULT '0', "status" "public"."projects_status_enum" NOT NULL DEFAULT 'DRAFT', "publishedAt" TIMESTAMP WITH TIME ZONE, "activeDeploymentId" uuid, "customDomain" text, CONSTRAINT "PK_6271df0a7aed1d6c0691ce6ac50" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_96e045ab8b0271e5f5a91eae1e" ON "projects"  ("slug") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_753b9ba6cac324c1ef82b9e48d" ON "projects"  ("activeDeploymentId") WHERE "activeDeploymentId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_918fdf7725e32f05262cb5b42c" ON "projects"  ("customDomain") WHERE "customDomain" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_361a53ae58ef7034adc3c06f09" ON "projects"  ("userId") `,
    );
    await queryRunner.query(
      `CREATE TABLE "ai_usages" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "userId" uuid NOT NULL, "projectId" uuid, "turnId" uuid, "purpose" character varying NOT NULL, "model" character varying NOT NULL, "inputTokens" integer NOT NULL, "outputTokens" integer NOT NULL, "cachedTokens" integer NOT NULL DEFAULT '0', "costUsd" numeric(10,6) NOT NULL, CONSTRAINT "PK_aa66ccf6db0ddb02b4983677df6" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_b3032350a38394e71a4642e0bc" ON "ai_usages"  ("userId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."assets_kind_enum" AS ENUM('UPLOAD', 'LOGO', 'STOCK')`,
    );
    await queryRunner.query(
      `CREATE TABLE "assets" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "kind" "public"."assets_kind_enum" NOT NULL, "storageKey" text, "url" character varying NOT NULL, "mimeType" character varying NOT NULL, "width" integer, "height" integer, "sizeBytes" integer, "alt" text, "attribution" jsonb, CONSTRAINT "PK_da96729a8b113377cfb6a62439c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e0703a2e9030e296fb714a7106" ON "assets"  ("projectId") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."chat_messages_role_enum" AS ENUM('USER', 'ASSISTANT', 'TOOL')`,
    );
    await queryRunner.query(
      `CREATE TABLE "chat_messages" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "turnId" uuid, "role" "public"."chat_messages_role_enum" NOT NULL, "content" text NOT NULL DEFAULT '', "toolCalls" jsonb, "toolCallId" text, "toolName" text, "toolResult" jsonb, "ui" jsonb, CONSTRAINT "PK_40c55ee0e571e268b0d3cd37d10" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_8e2f3207cb839cb44d03547509" ON "chat_messages"  ("projectId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."chat_turns_status_enum" AS ENUM('RUNNING', 'COMPLETED', 'FAILED', 'ABORTED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "chat_turns" ("id" uuid NOT NULL, "projectId" uuid NOT NULL, "status" "public"."chat_turns_status_enum" NOT NULL DEFAULT 'RUNNING', "promptVersion" character varying NOT NULL, "model" text, "error" text, "idempotencyKey" text, "startedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finishedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_9c119ef89d559a27ddc02f9d9ab" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_cef4c763f40a4d91ac0b74ff9b" ON "chat_turns"  ("idempotencyKey") WHERE "idempotencyKey" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "chat_turn_one_running_per_project" ON "chat_turns"  ("projectId") WHERE "status" = 'RUNNING'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5a4fe0d3cbbb7e8a7330676068" ON "chat_turns"  ("projectId", "startedAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."change_sets_source_enum" AS ENUM('AI', 'USER', 'TEMPLATE', 'REVERT', 'SYSTEM')`,
    );
    await queryRunner.query(
      `CREATE TABLE "change_sets" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "turnId" uuid, "toolCallId" text, "source" "public"."change_sets_source_enum" NOT NULL, "summary" character varying NOT NULL, "reason" text, "operations" jsonb NOT NULL, "contentVersion" integer NOT NULL, "revertsChangeSetId" uuid, "revertedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_58d9928d386f68ec41f87501e4f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_38e09403d00c67e302b342df05" ON "change_sets"  ("projectId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."contacts_status_enum" AS ENUM('NEW', 'CONTACTED', 'BOOKED', 'LOST')`,
    );
    await queryRunner.query(
      `CREATE TABLE "contacts" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "name" text, "email" citext, "phone" text, "message" text, "source" character varying NOT NULL, "status" "public"."contacts_status_enum" NOT NULL DEFAULT 'NEW', "notes" text NOT NULL DEFAULT '', "lastSubmissionAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "contact_has_identity" CHECK ("name" IS NOT NULL OR "email" IS NOT NULL OR "phone" IS NOT NULL), CONSTRAINT "PK_b99cd40cfd66a99f1571f4f72e6" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_841c9b45ed3697df848f0180e7" ON "contacts"  ("projectId", "email") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5a242447d71b5ad6a59f93b273" ON "contacts"  ("projectId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a1c465028075224209f35b6251" ON "contacts"  ("projectId", "status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."contact_activities_type_enum" AS ENUM('SUBMISSION', 'CREATED', 'UPDATED', 'STATUS_CHANGED', 'NOTE_ADDED')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."contact_activities_actor_enum" AS ENUM('OWNER', 'AI', 'SYSTEM', 'VISITOR')`,
    );
    await queryRunner.query(
      `CREATE TABLE "contact_activities" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "contactId" uuid NOT NULL, "type" "public"."contact_activities_type_enum" NOT NULL, "actor" "public"."contact_activities_actor_enum" NOT NULL, "data" jsonb NOT NULL, CONSTRAINT "PK_5b62f1e02330a83373cae01cae4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c4ba9aa3401fd18ef0db0aec0e" ON "contact_activities"  ("contactId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."deployments_status_enum" AS ENUM('QUEUED', 'BUILDING', 'LIVE', 'FAILED', 'SUPERSEDED')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."deployments_triggeredby_enum" AS ENUM('OWNER', 'AI', 'SYSTEM', 'VISITOR')`,
    );
    await queryRunner.query(
      `CREATE TABLE "deployments" ("id" uuid NOT NULL, "projectId" uuid NOT NULL, "status" "public"."deployments_status_enum" NOT NULL DEFAULT 'QUEUED', "contentVersion" integer NOT NULL, "snapshot" jsonb NOT NULL, "storagePrefix" text, "triggeredBy" "public"."deployments_triggeredby_enum" NOT NULL, "error" text, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "liveAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_1e5627acb3c950deb83fe98fc48" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_58e49c6e4ee91ee21a8e2e7eb6" ON "deployments"  ("projectId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."domain_connections_status_enum" AS ENUM('PENDING_DNS', 'PARTIAL', 'CONNECTED', 'MISCONFIGURED', 'STALE', 'REMOVED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "domain_connections" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "hostname" character varying NOT NULL, "apexHostname" character varying NOT NULL, "includeApex" boolean NOT NULL DEFAULT true, "redirectApexToWww" boolean NOT NULL DEFAULT true, "status" "public"."domain_connections_status_enum" NOT NULL DEFAULT 'PENDING_DNS', "registrarHint" text, "diagnostics" jsonb, "checkCount" integer NOT NULL DEFAULT '0', "lastCheckedAt" TIMESTAMP WITH TIME ZONE, "nextCheckAt" TIMESTAMP WITH TIME ZONE, "connectedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "REL_de9afc6c8eb30cddfd6a72f78c" UNIQUE ("projectId"), CONSTRAINT "PK_bc7e925bcb32f2d51f06163fafc" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_de9afc6c8eb30cddfd6a72f78c" ON "domain_connections"  ("projectId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_8492be96918352cd81b71c64c9" ON "domain_connections"  ("hostname") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."email_tokens_type_enum" AS ENUM('VERIFY_EMAIL', 'RESET_PASSWORD')`,
    );
    await queryRunner.query(
      `CREATE TABLE "email_tokens" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "userId" uuid NOT NULL, "type" "public"."email_tokens_type_enum" NOT NULL, "tokenHash" character varying NOT NULL, "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "usedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_08abb3fa348e894c274a6730d35" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0a5e6c81093655b770eabd0460" ON "email_tokens"  ("userId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_3c9d0517a29ae032a37e258d51" ON "email_tokens"  ("tokenHash") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."notifications_type_enum" AS ENUM('NEW_LEAD', 'DOMAIN_CONNECTED', 'DOMAIN_BROKEN', 'PUBLISH_FAILED', 'PAYMENT_FAILED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "notifications" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "userId" uuid NOT NULL, "projectId" uuid, "type" "public"."notifications_type_enum" NOT NULL, "payload" jsonb NOT NULL, "readAt" TIMESTAMP WITH TIME ZONE, "emailSentAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_eb224d6d3acf40220d84a63720" ON "notifications"  ("userId", "readAt") `,
    );
    await queryRunner.query(
      `CREATE TABLE "page_sections" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "type" character varying NOT NULL, "variant" character varying NOT NULL, "order" integer NOT NULL, "content" jsonb NOT NULL, "isVisible" boolean NOT NULL DEFAULT true, "version" integer NOT NULL DEFAULT '1', CONSTRAINT "page_section_order_nonnegative" CHECK ("order" >= 0), CONSTRAINT "PK_febb265da4ebfa7cf6bb0e732b4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_07dd229831375940c238dd2390" ON "page_sections"  ("projectId", "order") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."project_histories_type_enum" AS ENUM('BRAND', 'CONTENT', 'CHANGELOG')`,
    );
    await queryRunner.query(
      `CREATE TABLE "project_histories" ("id" uuid NOT NULL, "projectId" uuid NOT NULL, "type" "public"."project_histories_type_enum" NOT NULL, "content" text NOT NULL DEFAULT '', "compactedThroughChangeSetId" uuid, "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_6bf62eb7e95c30b0147ac2aff27" UNIQUE ("projectId", "type"), CONSTRAINT "PK_6d5eae647e7bd5d75d1b7fb2df4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "refresh_tokens" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "userId" uuid NOT NULL, "familyId" uuid NOT NULL, "tokenHash" character varying NOT NULL, "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, "revokedAt" TIMESTAMP WITH TIME ZONE, "replacedById" uuid, "userAgent" text, "ip" text, CONSTRAINT "PK_7d8bee0204106019488c4c50ffa" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_c25bc63d248ca90e8dcc1d92d0" ON "refresh_tokens"  ("tokenHash") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_40e9a8b923a1b3fb4429a5c624" ON "refresh_tokens"  ("familyId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_610102b60fea1455310ccd299d" ON "refresh_tokens"  ("userId") `,
    );
    await queryRunner.query(
      `CREATE TABLE "stripe_events" ("id" character varying NOT NULL, "type" character varying NOT NULL, "processedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_d3247bd5fc3f66b6982bbcdd897" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "subscriptions" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "userId" uuid NOT NULL, "stripeSubscriptionId" character varying NOT NULL, "stripePriceId" character varying NOT NULL, "status" character varying NOT NULL, "currentPeriodEnd" TIMESTAMP WITH TIME ZONE NOT NULL, "cancelAtPeriodEnd" boolean NOT NULL DEFAULT false, CONSTRAINT "REL_fbdba4e2ac694cf8c9cecf4dc8" UNIQUE ("userId"), CONSTRAINT "PK_a87248d73155605cf782be9ee5e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_fbdba4e2ac694cf8c9cecf4dc8" ON "subscriptions"  ("userId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_2b708d303a3196a61cc88d0893" ON "subscriptions"  ("stripeSubscriptionId") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."template_suggestions_status_enum" AS ENUM('PENDING', 'READY', 'FAILED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "template_suggestions" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "batchId" uuid NOT NULL, "templateId" uuid, "status" "public"."template_suggestions_status_enum" NOT NULL DEFAULT 'PENDING', "rank" integer NOT NULL, "title" text, "rationale" text, "theme" jsonb, "sections" jsonb, "error" text, CONSTRAINT "PK_867cd7dae0d6dee5e3f07722716" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_819b48f252a65d0bfbd91ca274" ON "template_suggestions"  ("projectId", "batchId") `,
    );
    await queryRunner.query(
      `CREATE TABLE "templates" ("id" uuid NOT NULL, "key" character varying NOT NULL, "name" character varying NOT NULL, "description" text NOT NULL, "verticals" text array NOT NULL, "vibes" text array NOT NULL, "theme" jsonb NOT NULL, "siteSettingsDefaults" jsonb NOT NULL, "sections" jsonb NOT NULL, "thumbnailUrl" text, "isActive" boolean NOT NULL DEFAULT true, "sortOrder" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_515948649ce0bbbe391de702ae5" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_526cbcc4e041988e65aec63bfb" ON "templates"  ("key") `,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" ADD CONSTRAINT "FK_361a53ae58ef7034adc3c06f09f" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_usages" ADD CONSTRAINT "FK_8b85e2c3b1bc05fd61dfe38d6b0" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_usages" ADD CONSTRAINT "FK_f5d340bc8f4e5635bc0b1dedcab" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "assets" ADD CONSTRAINT "FK_e0703a2e9030e296fb714a71068" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "chat_messages" ADD CONSTRAINT "FK_75c3820dfc49f4e5acd43f53dcf" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "chat_turns" ADD CONSTRAINT "FK_fd5f09e5427d327b08aaf7823ab" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "change_sets" ADD CONSTRAINT "FK_9f337a2ccf2ab692f1dc92ce1e9" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "contacts" ADD CONSTRAINT "FK_f52f1002a82a47b15c7ac231441" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "contact_activities" ADD CONSTRAINT "FK_de72ab7ddc59ecb1b38de14fd67" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "deployments" ADD CONSTRAINT "FK_14a57409d21ee0032132f200c2b" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "domain_connections" ADD CONSTRAINT "FK_de9afc6c8eb30cddfd6a72f78cf" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_tokens" ADD CONSTRAINT "FK_0a5e6c81093655b770eabd04600" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "FK_692a909ee0fa9383e7859f9b406" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "page_sections" ADD CONSTRAINT "FK_6e8deddf97891ccf0c19feb1aaf" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "project_histories" ADD CONSTRAINT "FK_dda1ff698cdbf77e4d4eff20d2a" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "refresh_tokens" ADD CONSTRAINT "FK_610102b60fea1455310ccd299de" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ADD CONSTRAINT "FK_fbdba4e2ac694cf8c9cecf4dc84" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "template_suggestions" ADD CONSTRAINT "FK_f1135437e178fc783c1b02309c7" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "template_suggestions" DROP CONSTRAINT "FK_f1135437e178fc783c1b02309c7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscriptions" DROP CONSTRAINT "FK_fbdba4e2ac694cf8c9cecf4dc84"`,
    );
    await queryRunner.query(
      `ALTER TABLE "refresh_tokens" DROP CONSTRAINT "FK_610102b60fea1455310ccd299de"`,
    );
    await queryRunner.query(
      `ALTER TABLE "project_histories" DROP CONSTRAINT "FK_dda1ff698cdbf77e4d4eff20d2a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "page_sections" DROP CONSTRAINT "FK_6e8deddf97891ccf0c19feb1aaf"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "FK_692a909ee0fa9383e7859f9b406"`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_tokens" DROP CONSTRAINT "FK_0a5e6c81093655b770eabd04600"`,
    );
    await queryRunner.query(
      `ALTER TABLE "domain_connections" DROP CONSTRAINT "FK_de9afc6c8eb30cddfd6a72f78cf"`,
    );
    await queryRunner.query(
      `ALTER TABLE "deployments" DROP CONSTRAINT "FK_14a57409d21ee0032132f200c2b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "contact_activities" DROP CONSTRAINT "FK_de72ab7ddc59ecb1b38de14fd67"`,
    );
    await queryRunner.query(
      `ALTER TABLE "contacts" DROP CONSTRAINT "FK_f52f1002a82a47b15c7ac231441"`,
    );
    await queryRunner.query(
      `ALTER TABLE "change_sets" DROP CONSTRAINT "FK_9f337a2ccf2ab692f1dc92ce1e9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "chat_turns" DROP CONSTRAINT "FK_fd5f09e5427d327b08aaf7823ab"`,
    );
    await queryRunner.query(
      `ALTER TABLE "chat_messages" DROP CONSTRAINT "FK_75c3820dfc49f4e5acd43f53dcf"`,
    );
    await queryRunner.query(
      `ALTER TABLE "assets" DROP CONSTRAINT "FK_e0703a2e9030e296fb714a71068"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_usages" DROP CONSTRAINT "FK_f5d340bc8f4e5635bc0b1dedcab"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_usages" DROP CONSTRAINT "FK_8b85e2c3b1bc05fd61dfe38d6b0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" DROP CONSTRAINT "FK_361a53ae58ef7034adc3c06f09f"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_526cbcc4e041988e65aec63bfb"`);
    await queryRunner.query(`DROP TABLE "templates"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_819b48f252a65d0bfbd91ca274"`);
    await queryRunner.query(`DROP TABLE "template_suggestions"`);
    await queryRunner.query(`DROP TYPE "public"."template_suggestions_status_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_2b708d303a3196a61cc88d0893"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_fbdba4e2ac694cf8c9cecf4dc8"`);
    await queryRunner.query(`DROP TABLE "subscriptions"`);
    await queryRunner.query(`DROP TABLE "stripe_events"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_610102b60fea1455310ccd299d"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_40e9a8b923a1b3fb4429a5c624"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_c25bc63d248ca90e8dcc1d92d0"`);
    await queryRunner.query(`DROP TABLE "refresh_tokens"`);
    await queryRunner.query(`DROP TABLE "project_histories"`);
    await queryRunner.query(`DROP TYPE "public"."project_histories_type_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_07dd229831375940c238dd2390"`);
    await queryRunner.query(`DROP TABLE "page_sections"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_eb224d6d3acf40220d84a63720"`);
    await queryRunner.query(`DROP TABLE "notifications"`);
    await queryRunner.query(`DROP TYPE "public"."notifications_type_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_3c9d0517a29ae032a37e258d51"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_0a5e6c81093655b770eabd0460"`);
    await queryRunner.query(`DROP TABLE "email_tokens"`);
    await queryRunner.query(`DROP TYPE "public"."email_tokens_type_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_8492be96918352cd81b71c64c9"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_de9afc6c8eb30cddfd6a72f78c"`);
    await queryRunner.query(`DROP TABLE "domain_connections"`);
    await queryRunner.query(`DROP TYPE "public"."domain_connections_status_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_58e49c6e4ee91ee21a8e2e7eb6"`);
    await queryRunner.query(`DROP TABLE "deployments"`);
    await queryRunner.query(`DROP TYPE "public"."deployments_triggeredby_enum"`);
    await queryRunner.query(`DROP TYPE "public"."deployments_status_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_c4ba9aa3401fd18ef0db0aec0e"`);
    await queryRunner.query(`DROP TABLE "contact_activities"`);
    await queryRunner.query(`DROP TYPE "public"."contact_activities_actor_enum"`);
    await queryRunner.query(`DROP TYPE "public"."contact_activities_type_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_a1c465028075224209f35b6251"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_5a242447d71b5ad6a59f93b273"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_841c9b45ed3697df848f0180e7"`);
    await queryRunner.query(`DROP TABLE "contacts"`);
    await queryRunner.query(`DROP TYPE "public"."contacts_status_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_38e09403d00c67e302b342df05"`);
    await queryRunner.query(`DROP TABLE "change_sets"`);
    await queryRunner.query(`DROP TYPE "public"."change_sets_source_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_5a4fe0d3cbbb7e8a7330676068"`);
    await queryRunner.query(`DROP INDEX "public"."chat_turn_one_running_per_project"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_cef4c763f40a4d91ac0b74ff9b"`);
    await queryRunner.query(`DROP TABLE "chat_turns"`);
    await queryRunner.query(`DROP TYPE "public"."chat_turns_status_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_8e2f3207cb839cb44d03547509"`);
    await queryRunner.query(`DROP TABLE "chat_messages"`);
    await queryRunner.query(`DROP TYPE "public"."chat_messages_role_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_e0703a2e9030e296fb714a7106"`);
    await queryRunner.query(`DROP TABLE "assets"`);
    await queryRunner.query(`DROP TYPE "public"."assets_kind_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_b3032350a38394e71a4642e0bc"`);
    await queryRunner.query(`DROP TABLE "ai_usages"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_361a53ae58ef7034adc3c06f09"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_918fdf7725e32f05262cb5b42c"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_753b9ba6cac324c1ef82b9e48d"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_96e045ab8b0271e5f5a91eae1e"`);
    await queryRunner.query(`DROP TABLE "projects"`);
    await queryRunner.query(`DROP TYPE "public"."projects_status_enum"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_ac93ff9e08de69839bde009193"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_97672ac88f789774dd47f7c8be"`);
    await queryRunner.query(`DROP TABLE "users"`);
  }
}
