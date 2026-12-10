import type { ApiKeyScope, OrngBotIntegrationStatus } from '@repo/shared/assistant';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

export interface OrngBotIntegrationOptions {
  showPopup: boolean;
  syncMemory: boolean;
  /** ORNGBOT-CONNECT-PLAN OC2.2: what the key the owner approved may do (absent on a key pasted before: all four). */
  scopes?: ApiKeyScope[];
  /** OC2.3: the key reaches every bot of the account (false: limited to chosen ones). */
  allBots?: boolean;
  /**
   * OPEN-SOURCE-PLAN OS0.7: with another server's OrngBot (`ORNGBOT_URL`), the popup's script there (the bot's own
   * embed snippet) and the origins the site's CSP lets it use (its widget host and the logo's host).
   */
  widget?: { script: string; origins: string[] };
}

/**
 * ORNGBOT-APP-PLAN section 7 (BA7.1): an OrngPages project connected to OrngBot through its public API, like any other
 * platform. The owner's secret key is sealed with the site secrets' master keys (`site-secrets.crypto.ts`, additional
 * data `<projectId>:orngbot:<keyVersion>`); it never goes back to the browser.
 */
@Entity('project_integrations')
@Index('UQ_project_integrations_kind', ['projectId', 'kind'], { unique: true })
export class ProjectIntegrationEntity extends BaseEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column('text')
  kind!: 'orngbot';

  /** The owner's key, sealed (BA7): approved through "Connect with OrngBot" (ORNGBOT-CONNECT-PLAN OC2.2), or pasted
   * before it. */
  @Column({ type: 'text', nullable: true })
  keyVersion!: string | null;

  @Column({ type: 'bytea', nullable: true })
  iv!: Buffer | null;

  @Column({ type: 'bytea', nullable: true })
  ciphertext!: Buffer | null;

  @Column({ type: 'bytea', nullable: true })
  authTag!: Buffer | null;

  /** `obk_live_••••4f2a`. */
  @Column({ type: 'text', nullable: true })
  keyHint!: string | null;

  /** PK3.1: the newest bot lead copied into the project's Leads. */
  @Column({ type: 'timestamptz', nullable: true })
  leadsSyncedAt!: Date | null;

  @Column('text')
  botPublicId!: string;

  /** BA15.4: OrngBot's id for the bot, used in API paths (`/bots/{botId}/…`); null on rows from before. */
  @Column({ type: 'text', nullable: true })
  botId!: string | null;

  /** The key's id (`GET /key`): the popup shows only while that key is live and reaches the bot (17.5). */
  @Column({ type: 'uuid', nullable: true })
  apiKeyId!: string | null;

  @Column('text')
  botName!: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  options!: Partial<OrngBotIntegrationOptions>;

  @Column({ type: 'text', default: 'ok' })
  status!: OrngBotIntegrationStatus;

  @Column({ type: 'timestamptz', nullable: true })
  lastSyncAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  lastError!: string | null;
}
