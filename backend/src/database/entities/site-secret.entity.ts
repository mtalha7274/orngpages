import {
  BeforeInsert,
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { ProjectEntity } from './project.entity';

/** The secrets a site may hold (DY4: the owner's Stripe; STORE-LEGAL-REVIEW §3: our Stripe App's tokens). */
export const SITE_SECRET_NAMES = [
  'stripe_key',
  'stripe_webhook_secret',
  'stripe_refresh_token',
  'stripe_access_token',
] as const;
export type SiteSecretName = (typeof SITE_SECRET_NAMES)[number];

/**
 * DYNAMIC-SITES-PLAN §16, DY4.1: one encrypted secret of a site. AES-256-GCM with a random 12-byte IV and additional
 * authenticated data `<projectId>:<name>:<keyVersion>`, so a value copied to another site, name or key version fails
 * to decrypt. Never granted to the app role; deleted with the site.
 */
@Entity('site_secrets')
@Index('IDX_site_secrets_name', ['projectId', 'name'], { unique: true })
export class SiteSecretEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_site_secrets_project' })
  project!: ProjectEntity;

  /** A managed name (`SITE_SECRET_NAMES`) or an owner's own (`MAILCHIMP_API_KEY`, APP-INTENT-PLAN AD16). */
  @Column({ type: 'text' })
  name!: SiteSecretName | (string & {});

  /** AD16: the group it shows in (Cloud → Secrets); null for the managed ones (Stripe). */
  @Column({ type: 'text', nullable: true })
  group!: string | null;

  /** AD16: what it's for, in the owner's or the AI's words. */
  @Column({ type: 'text', nullable: true })
  description!: string | null;

  /** The master key version it's encrypted with (`v1`). */
  @Column({ type: 'text' })
  keyVersion!: string;

  @Column({ type: 'bytea' })
  iv!: Buffer;

  @Column({ type: 'bytea' })
  ciphertext!: Buffer;

  @Column({ type: 'bytea' })
  authTag!: Buffer;

  /** `rk_live_••••4f2a`: enough to recognise it, useless to anyone else. */
  @Column({ type: 'text' })
  hint!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}

export const SITE_SECRET_ACTIONS = [
  'ADD',
  'REPLACE',
  'DELETE',
  'FAILED_USE',
  'ROTATE',
  'SEND',
] as const;
export type SiteSecretAction = (typeof SITE_SECRET_ACTIONS)[number];

/** DY4.1: who did what to a site's secrets, and when a stored one failed to work. Never the value. */
@Entity('site_secret_events')
@Check(
  'site_secret_events_action',
  `"action" IN ('ADD', 'REPLACE', 'DELETE', 'FAILED_USE', 'ROTATE', 'SEND')`,
)
@Index('IDX_site_secret_events_project', ['projectId', 'createdAt'])
export class SiteSecretEventEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_site_secret_events_project' })
  project!: ProjectEntity;

  @Column({ type: 'text' })
  name!: SiteSecretName | (string & {});

  @Column({ type: 'text' })
  action!: SiteSecretAction;

  /** `owner:<userId>`, `admin`, or `system` (rotation, a failed use, sending). */
  @Column({ type: 'text' })
  actor!: string;

  /** A short reason for FAILED_USE ("decrypt", "stripe 401"); never a value. */
  @Column({ type: 'text', nullable: true })
  detail!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}
