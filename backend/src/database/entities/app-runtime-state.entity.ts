import { Column, Entity, PrimaryColumn, Index, ManyToOne, JoinColumn, Check } from 'typeorm';
import { ProjectEntity } from './project.entity';
@Entity('app_runtime_state')
@Check('app_runtime_state_env', "\"env\" IN ('live','preview')")
@Index('app_runtime_expiry', ['expiresAt'], { where: '"expiresAt" IS NOT NULL' })
export class AppRuntimeStateEntity {
  @PrimaryColumn('uuid', { primaryKeyConstraintName: 'PK_app_runtime_state' }) projectId!: string;
  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_app_runtime_state_project' })
  project!: ProjectEntity;
  @PrimaryColumn('text', { primaryKeyConstraintName: 'PK_app_runtime_state' }) env!: string;
  @PrimaryColumn('text', { primaryKeyConstraintName: 'PK_app_runtime_state' }) kind!: string;
  @PrimaryColumn('text', { primaryKeyConstraintName: 'PK_app_runtime_state' }) key!: string;
  @Column('jsonb', { default: {} }) value!: Record<string, unknown>;
  @Column('timestamptz', { nullable: true }) expiresAt!: Date | null;
}
