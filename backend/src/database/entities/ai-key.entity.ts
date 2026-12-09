import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

/** AI-KEYS-PLAN AK2.1: `site` is the project's own (used by useAI, never revealed); `secret` keys are for other tools. */
export type AiKeyKind = 'site' | 'secret';

/**
 * AI-KEYS-PLAN AK2: a project's AI keys. Calls are paid by the project's owner at the time of the call. The month's
 * counters reset on the first call of a new month (`spentMonth`). Only the api process reads this table.
 */
@Entity('ai_keys')
@Index('IDX_ai_keys_project', ['projectId', 'createdAt'])
export class AiKeyEntity extends BaseEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column({ type: 'text' })
  kind!: AiKeyKind;

  @Column({ type: 'text' })
  name!: string;

  /** Secret keys only: the first characters, for the owner to tell keys apart (`opk_live_AbCd`). */
  @Column({ type: 'text', nullable: true })
  prefix!: string | null;

  /** Secret keys only: SHA-256 of the key. The key itself is shown once and never kept. */
  @Column({ type: 'text', nullable: true, unique: true, select: false })
  hash!: string | null;

  /** Null: no cap. Micros (1 credit = 10,000). */
  @Column({ type: 'bigint', nullable: true })
  monthlyCapMicros!: string | null;

  @Column({ type: 'bigint', default: 0 })
  spentMicros!: string;

  @Column({ type: 'int', default: 0 })
  calls!: number;

  /** `YYYY-MM` (UTC) the counters belong to. */
  @Column({ type: 'text', nullable: true })
  spentMonth!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  pausedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  @Column({ type: 'text', default: 'owner' })
  createdBy!: 'owner' | 'agent';
}
