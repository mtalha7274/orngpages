import { Column, Entity, Index, JoinColumn, OneToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

export type DomainStatus =
  'PENDING_DNS' | 'PARTIAL' | 'CONNECTED' | 'MISCONFIGURED' | 'STALE' | 'REMOVED';
export const DOMAIN_STATUSES: DomainStatus[] = [
  'PENDING_DNS',
  'PARTIAL',
  'CONNECTED',
  'MISCONFIGURED',
  'STALE',
  'REMOVED',
];

@Entity('domain_connections')
export class DomainConnectionEntity extends BaseEntity {
  @Index({ unique: true })
  @Column('uuid')
  projectId!: string;

  @OneToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  /** Canonical host the site is served on, e.g. www.acmepools.com. */
  @Index({ unique: true })
  @Column()
  hostname!: string;

  @Column()
  apexHostname!: string;

  @Column({ type: 'boolean', default: true })
  includeApex!: boolean;

  @Column({ type: 'boolean', default: true })
  redirectApexToWww!: boolean;

  @Column({ type: 'enum', enum: DOMAIN_STATUSES, default: 'PENDING_DNS' })
  status!: DomainStatus;

  /** godaddy | namecheap | squarespace | cloudflare | other. */
  @Column({ type: 'text', nullable: true })
  registrarHint!: string | null;

  /** Last resolver answers per record + a human hint. */
  @Column({ type: 'jsonb', nullable: true })
  diagnostics!: unknown;

  @Column({ type: 'int', default: 0 })
  checkCount!: number;

  @Column({ type: 'timestamptz', nullable: true })
  lastCheckedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  nextCheckAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  connectedAt!: Date | null;
}
