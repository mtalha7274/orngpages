import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSuggestionFeedback1758000000004 implements MigrationInterface {
  name = 'AddSuggestionFeedback1758000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "template_suggestions" ADD "feedback" jsonb`);
    await queryRunner.query(`ALTER TABLE "template_suggestions" ADD "seo" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "template_suggestions" DROP COLUMN "seo"`);
    await queryRunner.query(`ALTER TABLE "template_suggestions" DROP COLUMN "feedback"`);
  }
}
