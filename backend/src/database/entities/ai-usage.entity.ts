import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';
import { UserEntity } from './user.entity';

@Entity('ai_usages')
@Index(['userId', 'createdAt'])
@Index('IDX_ai_usages_project_created', ['projectId', 'createdAt'])
export class AiUsageEntity extends AppendOnlyEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column('uuid', { nullable: true })
  projectId!: string | null;

  @ManyToOne(() => ProjectEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity | null;

  @Column('uuid', { nullable: true })
  runId!: string | null;

  /** ORNGBOT-PLAN: a chat assistant's answer (no FK: usage outlives a deleted bot for the admin's totals). */
  @Column('uuid', { nullable: true })
  botId!: string | null;

  @Column()
  purpose!: string;

  @Column()
  model!: string;

  @Column('int')
  inputTokens!: number;

  @Column('int')
  outputTokens!: number;

  @Column({ type: 'int', default: 0 })
  cachedTokens!: number;

  /** Z12: what the call cost: the provider's billed cost when it reported one (`billedUsd`), else `estimatedUsd`.
   * Credits, caps, the daily limit and the admin all read this. */
  @Column({ type: 'decimal', precision: 10, scale: 6 })
  costUsd!: string;

  /** Z12: our catalog estimate (tokens × catalog price), to spot stale prices. Null on rows before Z12. */
  @Column({ type: 'decimal', precision: 10, scale: 6, nullable: true })
  estimatedUsd!: string | null;

  /** Z12: the provider's id for the call (OpenRouter's generation id), for reconciling one call. */
  @Column({ type: 'text', nullable: true })
  generationId!: string | null;

  /** FOLLOW-THROUGH-PLAN T7.1: agent calls only (null elsewhere): the lane, the call's time, its time to first
   * token and the host that served it. `billedUsd` is what the provider billed, on every call that reports it. */
  @Column({ type: 'text', nullable: true })
  lane!: string | null;

  @Column({ type: 'int', nullable: true })
  ms!: number | null;

  @Column({ type: 'int', nullable: true })
  ttftMs!: number | null;

  @Column({ type: 'text', nullable: true })
  host!: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 6, nullable: true })
  billedUsd!: string | null;

  /** AI-KEYS-PLAN AK5.1: AI in an owner's app: the key that paid (no FK: usage outlives a revoked or deleted key),
   * and the app's task (`app/ai.json`), null for the API. */
  @Column('uuid', { nullable: true })
  aiKeyId!: string | null;

  @Column({ type: 'text', nullable: true })
  aiTask!: string | null;
}
