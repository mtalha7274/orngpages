import type { AbuseReportReason } from '@repo/shared/publish';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

export type AbuseReportStatus = 'open' | 'dismissed' | 'taken_down';

/**
 * SECURITY-FIXES-PLAN SF2.2: a visitor's "Report abuse". The reporter's network is kept only as a hash, to count
 * different visitors (SF2.4); their email only when they gave one for a reply.
 */
@Entity('abuse_reports')
@Index('IDX_abuse_reports_host', ['host', 'createdAt'])
@Index('IDX_abuse_reports_status', ['status', 'createdAt'])
export class AbuseReportEntity extends BaseEntity {
  /** The reported site's host, as the visitor sent it (lowercased). */
  @Column('text')
  host!: string;

  /** The site it resolved to; null when the host isn't one of ours (kept, so we see what people report). */
  @Column('uuid', { nullable: true })
  projectId!: string | null;

  @ManyToOne(() => ProjectEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity | null;

  @Column('text')
  reason!: AbuseReportReason;

  @Column('text', { default: '' })
  details!: string;

  @Column('text', { nullable: true })
  email!: string | null;

  /** sha256 of the reporter's network, never the address. */
  @Column('text')
  networkHash!: string;

  @Column('text', { default: 'open' })
  status!: AbuseReportStatus;

  @Column('text', { nullable: true })
  decidedBy!: string | null;

  @Column('timestamptz', { nullable: true })
  decidedAt!: Date | null;
}
