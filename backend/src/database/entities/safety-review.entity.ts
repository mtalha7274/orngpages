import type { AdminSafetySignal } from '@repo/shared/admin';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

export type SafetyVerdict = 'pass' | 'hold' | 'block';
export type SafetyDecision = 'approved' | 'blocked' | 'dismissed';
export type SafetySignal = AdminSafetySignal;

/**
 * SECURITY-FIXES-PLAN SF1.8: one scam check that found something (a publish with no signals leaves no row). `verdict`
 * is what the check concluded: `pass` when the AI check cleared a flagged site (SF1.5), so the signals stay on record.
 * A row in `enforce` mode with `hold` or `block` and no `decision` waits in the admin's "Held sites" (SF1.7). An
 * approved row lets later publishes through unless they bring new signals (SF1.6).
 */
@Entity('safety_reviews')
@Index('IDX_safety_reviews_project', ['projectId', 'createdAt'])
export class SafetyReviewEntity extends BaseEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  /** The project's `contentVersion` the check read; an approval holds for it (SF1.6). */
  @Column('int')
  contentVersion!: number;

  /** `publish`: the check at publish. `report`: a visitor's report on a site the check had flagged (SF2.4). */
  @Column('text', { default: 'publish' })
  source!: 'publish' | 'report';

  /** `SAFETY_CHECK_MODE` at the time: `report` rows were only logged. */
  @Column('text')
  mode!: 'report' | 'enforce';

  @Column('text')
  verdict!: SafetyVerdict;

  @Column('jsonb', { default: [] })
  signals!: SafetySignal[];

  @Column('text', { nullable: true })
  aiVerdict!: 'business' | 'likely_scam' | null;

  @Column('text', { nullable: true })
  aiReason!: string | null;

  @Column('text', { nullable: true })
  decision!: SafetyDecision | null;

  /** Who decided (the admin login is shared, so the reason names the person; this is the login's email). */
  @Column('text', { nullable: true })
  decidedBy!: string | null;

  @Column('timestamptz', { nullable: true })
  decidedAt!: Date | null;
}
