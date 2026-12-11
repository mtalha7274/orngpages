import type {
  ClosedNotice,
  IntakeDraft,
  SearchSettings,
  Seo,
  SiteSettings,
  Theme,
} from '@repo/shared';
import type { CapabilityId, StoreSettings } from '@repo/shared/app';
import { Column, DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { UserEntity } from './user.entity';

export type ProjectStatus = 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED';
export const PROJECT_STATUSES: ProjectStatus[] = ['DRAFT', 'PUBLISHED', 'UNPUBLISHED'];

/** Why an `UNPUBLISHED` project went offline — `OWNER` (the owner's own unpublish action) never
 * auto-restores; `SUBSCRIPTION_ENDED` (B13.4.3) auto-restores its last live deployment on resubscribe
 * (B13.4.4); `TAKEDOWN` (B15.4.6, `pnpm ops:takedown`) is an operator moderation action — like `OWNER` it
 * never auto-restores, and unlike `OWNER` it also blocks the owner from manually republishing (enforced in
 * `DeploymentsService.create`) until an operator clears it by hand. `null` for a project that was never
 * published or is currently `PUBLISHED`. */
export type UnpublishReason = 'OWNER' | 'SUBSCRIPTION_ENDED' | 'TAKEDOWN' | 'SUSPENDED';
/** `SUSPENDED` (ADMIN-PLAN A3.3): the owner's account was suspended; unsuspending brings these back. */
export const UNPUBLISH_REASONS: UnpublishReason[] = [
  'OWNER',
  'SUBSCRIPTION_ENDED',
  'TAKEDOWN',
  'SUSPENDED',
];

export type SafetyStatus = 'clear' | 'held' | 'blocked';

@Entity('projects')
@Index(['userId'])
export class ProjectEntity extends BaseEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  /** Business name. */
  @Column()
  name!: string;

  @Index({ unique: true })
  @Column()
  slug!: string;

  @Column({ type: 'text', nullable: true })
  businessType!: string | null;

  @Column({ type: 'jsonb', default: {} })
  intakeAnswers!: IntakeDraft;

  /** CAPABILITIES-PLAN CB1: capabilities turned on (Database, Users…), by the owner, the AI or a save that uses one. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  capabilities!: CapabilityId[];

  /** CODE-EXPORT-PLAN CE1.13: files and folders (`src/sections/`) the owner locked from the AI. Kept on transfer. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  codeLockedPaths!: string[];

  @Column({ type: 'timestamptz', nullable: true })
  intakeCompletedAt!: Date | null;

  /** LAUNCH-FIXES-PLAN L2.1: the first build finished cleanly (or a template/owner/AI version predates this). Until
   * set, edit requests are routed to the build lane to finish the site. */
  @Column({ type: 'timestamptz', nullable: true })
  firstBuildCompletedAt!: Date | null;

  @Column({ type: 'jsonb' })
  theme!: Theme;

  /** name, logo, phone, email, address, hours, socials. */
  @Column({ type: 'jsonb' })
  siteSettings!: SiteSettings;

  @Column({ type: 'jsonb', default: {} })
  seo!: Partial<Seo>;

  /** Bumped on every ChangeSet; compared with the live deployment's snapshot version. */
  @Column({ type: 'int', default: 0 })
  contentVersion!: number;

  @Column({ type: 'enum', enum: PROJECT_STATUSES, default: 'DRAFT' })
  status!: ProjectStatus;

  @Column({ type: 'enum', enum: UNPUBLISH_REASONS, nullable: true })
  unpublishReason!: UnpublishReason | null;

  /** Operator's free-text reason, set only alongside `unpublishReason: 'TAKEDOWN'` (B15.4.6). */
  @Column({ type: 'text', nullable: true })
  takedownReason!: string | null;

  /** SECURITY-FIXES-PLAN SF1.8: the scam check's say. `held`: waiting for our review; `blocked`: refused (by a rule, or
   * by us). Either way new publishes don't go live (the live version stays), and a lapsed plan coming back never
   * brings the site back. Moving the project to another account keeps it. */
  @Column({ type: 'text', default: 'clear' })
  safetyStatus!: SafetyStatus;

  /** OFFER-PLAN OF6.4: the live app reached a safety ceiling (`records` or `accounts`), found by the worker's hourly
   * check and cleared once it's under again; shown to our team only. `appCeilingAlertedAt`: the last email to
   * `ADMIN_EMAIL` about it (at most one a day). */
  @Column({ type: 'timestamptz', nullable: true })
  appCeilingAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  appCeilingKind!: 'records' | 'accounts' | null;

  @Column({ type: 'timestamptz', nullable: true })
  appCeilingAlertedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;

  @Index({ unique: true, where: '"activeDeploymentId" IS NOT NULL' })
  @Column('uuid', { nullable: true })
  activeDeploymentId!: string | null;

  /** CODE-SITE-PLAN C2.1: the head of the site's code (`code_versions`); null until converted. */
  @Column('uuid', { nullable: true })
  codeVersionId!: string | null;

  /** Mirrors DomainConnection.hostname once CONNECTED. */
  @Index({ unique: true, where: '"customDomain" IS NOT NULL' })
  @Column({ type: 'text', nullable: true })
  customDomain!: string | null;

  /** EXPERIENCE-PLAN U8.2: the "Closed today" banner; it hides itself after `until`. */
  @Column({ type: 'jsonb', nullable: true })
  closedNotice!: ClosedNotice | null;

  /** MULTI-PROJECT M1.1: set when the owner deletes the site. TypeORM leaves soft-deleted rows out of every
   * `find`/QueryBuilder read (the owner guard, the sites host, the project cap), so a deleted site is gone
   * everywhere at once; `ProjectLifecycleService` restores it within the window or hard-deletes it after. */
  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  /** SHARED-DATA-PLAN SD1.1: the project whose data this one uses (records, visitor accounts, files, live updates);
   * null for its own. Set only by `DataLinkService` (same owner, no chains). */
  @Column({ type: 'uuid', nullable: true })
  dataHomeId!: string | null;

  /** M1.5: a screenshot of the home page for the "Your sites" grid; null until one is taken. */
  @Column({ type: 'text', nullable: true })
  thumbnailUrl!: string | null;

  /** ANALYTICS-SEO-PLAN AS1.9-AS1.11: search engines and AI crawlers; applies to the live site when saved. */
  @Column({ type: 'jsonb', default: {} })
  searchSettings!: Partial<SearchSettings>;
  /** DYNAMIC-SITES-PLAN §5.4: bumped whenever live records change; the data refresh re-renders the live version
   * into `r<dataRevision>/` (DY2.4). */
  @Column({ type: 'int', default: 0 })
  dataRevision!: number;

  /** DY2.4: set when the live pages couldn't be refreshed after records changed (all retries failed); cleared by the
   * next refresh that works. Database → Products shows a banner while it's set. */
  @Column({ type: 'timestamptz', nullable: true })
  dataRefreshFailedAt!: Date | null;

  /** DYNAMIC-SITES-PLAN DY3.9: what the owner set in Settings → Store (fulfilment, fees, tax, how to pay); null until
   * they open it (`DEFAULT_STORE_SETTINGS` apply). Not in files: Undo of site changes shouldn't touch it. */
  @Column({ type: 'jsonb', nullable: true })
  storeSettings!: StoreSettings | null;

  /** DY4.3: the site's Stripe connection, without the keys (those are in `site_secrets`). The `apps` process reads it
   * to offer card payments and say "Test mode". */
  @Column({ type: 'jsonb', nullable: true })
  cardPayments!: CardConnection | null;

  /** CODE-EXPORT-PLAN CE4.2: the outside sites an exported lead form may post from (normalised origins, at most
   * `MAX_FORM_ORIGINS`). Settings → Sites where your forms work. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  formOrigins!: string[];

  /** CLONE-IMPORT-PLAN LF4.3: the owner's own https address the site's forms post to instead of Leads (a plain
   * browser form post); null sends them to Leads. Reaches the live site with a re-render. */
  @Column({ type: 'text', nullable: true })
  formEndpointUrl!: string | null;

  /** CLONE-IMPORT-PLAN CN4.4: the site this project was cloned from, and whether the owner confirmed the rights. CN6.5:
   * `match`, the last pixel comparison of the build with the source (0 to 1, overall and per page; `passes`: the fix
   * passes it drove), set by `CloneMatchService.record`. */
  @Column({ type: 'jsonb', nullable: true })
  clonedFrom!: {
    url: string;
    at: string;
    rightsConfirmed: boolean;
    match?: { score: number; pages: { path: string; score: number }[]; passes: number; at: string };
  } | null;

  /** SELF-HOSTED-TO-HOSTED OS6.5: secrets an imported project used, by name only, until the owner fills them in. */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  awaitingSecrets!: AwaitingSecret[];

  /** CLONE-IMPORT-PLAN IM4.4: the zip (or, later, the GitHub repo) this project was imported from. */
  @Column({ type: 'jsonb', nullable: true })
  importedFrom!: { source: 'zip' | 'github'; name: string; at: string } | null;
}

/** A secret a moved project needs: its name, and the group and note it had. */
export interface AwaitingSecret {
  name: string;
  group: string | null;
  description: string | null;
}

/** DY4.3: what we know about an owner's Stripe account; nothing in it is secret. */
export interface CardConnection {
  /** STORE-LEGAL-REVIEW §3: `app`, our Stripe App (OAuth tokens); `key`, a restricted key the owner pasted. Older rows
   * have none: a key. */
  method?: 'app' | 'key';
  /** `app`: when the stored access token stops working (they last an hour; the refresh token renews them). */
  accessExpiresAt?: string | null;
  accountId: string | null;
  accountName: string | null;
  livemode: boolean;
  keyHint: string;
  /** The webhook endpoint we created in their Stripe (null: added by hand, or not yet). */
  webhookEndpointId: string | null;
  webhook: 'auto' | 'manual' | 'missing';
  connectedAt: string;
}
