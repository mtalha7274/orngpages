import type { RenderAsset, SearchSettings, Section, Seo, SiteSettings, Theme } from '@repo/shared';
import type { AppDefinition } from '@repo/shared/app';
import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { ProjectEntity } from './project.entity';
import type { PublishedForm } from '../../code/publish/render-code-site';
import { ACTORS, type Actor } from './enums';

export type DeploymentStatus = 'QUEUED' | 'BUILDING' | 'LIVE' | 'FAILED' | 'SUPERSEDED';
export const DEPLOYMENT_STATUSES: DeploymentStatus[] = [
  'QUEUED',
  'BUILDING',
  'LIVE',
  'FAILED',
  'SUPERSEDED',
];

export interface DeploymentSnapshot {
  theme: Theme;
  siteSettings: SiteSettings;
  seo: Seo;
  sections: Section[];
  /** Resolved at publish time (B10.2.1) — a later asset deletion or edit must never change what a past,
   * immutable deployment actually rendered. */
  assets: Record<string, RenderAsset>;
  /** `SECTION_SCHEMA_VERSION` at the moment of publish (B5.6.1). */
  schemaVersion: number;
  /** CODE-SITE-PLAN C7: a code site's whole file tree at publish (sections is then empty). */
  code?: Record<string, string>;
  /** The lead forms on a code site's pages, with their field rules (form ingestion, B11.1). */
  forms?: PublishedForm[];
}

@Entity('deployments')
@Index(['projectId', 'createdAt'])
export class DeploymentEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  /** TEAMS-PLAN TM1.3: the person who did it (null: the owner, or rows from before). */
  @Column('uuid', { nullable: true })
  actorUserId!: string | null;

  @Column({ type: 'enum', enum: DEPLOYMENT_STATUSES, default: 'QUEUED' })
  status!: DeploymentStatus;

  @Column('int')
  contentVersion!: number;

  /** Immutable: {theme, siteSettings, seo, sections} at the moment of publish. */
  @Column({ type: 'jsonb' })
  snapshot!: DeploymentSnapshot;

  /** CODE-SITE-PLAN C7: the code version this deployment published (null for section-era deployments). */
  @Column('uuid', { nullable: true })
  codeVersionId!: string | null;

  @Column({ type: 'text', nullable: true })
  storagePrefix!: string | null;

  /** DYNAMIC-SITES-PLAN §3.3: the published app definition the App API enforces (null: the site has no app). */
  @Column({ type: 'jsonb', nullable: true })
  appDefinition!: AppDefinition | null;

  /** §5.4: the project's `dataRevision` the files under `contentPrefix` were rendered with. */
  @Column({ type: 'int', default: 0 })
  dataRevision!: number;

  /** §5.4: where the current pages live after a data refresh (`<storagePrefix>r<revision>/`); null: `storagePrefix`. */
  @Column({ type: 'text', nullable: true })
  contentPrefix!: string | null;

  /** ANALYTICS-SEO-PLAN AS1.1: the host the live pages name (canonical, `og:url`, sitemap); null before AS1.1. */
  @Column({ type: 'text', nullable: true })
  renderedHost!: string | null;

  /** AS1.9-AS1.11: the project's `searchSettings` the live pages were rendered with; null means the defaults. */
  @Column({ type: 'jsonb', nullable: true })
  renderedSearch!: Partial<SearchSettings> | null;

  @Column({ type: 'enum', enum: ACTORS })
  triggeredBy!: Actor;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  /** Created via `POST /deployments/:id/rollback` rather than a normal publish (B10.5.2, `Deployment.isRollback`). */
  @Column({ type: 'boolean', default: false })
  isRollback!: boolean;

  /** `ChangeSet.summary` values folded in since the previous deployment (B10.2.1's "Publish 3 changes?"). */
  @Column({ type: 'jsonb', default: [] })
  changeSummaries!: string[];

  /** False once its files are deleted by the retention sweep (B10.2.6) — kept as a row for history, but can
   * no longer be rendered or rolled back to. */
  @Column({ type: 'boolean', default: true })
  restorable!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  liveAt!: Date | null;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}
