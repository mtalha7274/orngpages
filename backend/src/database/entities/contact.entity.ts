import type { ContactField, ContactStatus } from '@repo/shared/contacts';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

export const CONTACT_STATUSES: ContactStatus[] = ['NEW', 'CONTACTED', 'BOOKED', 'LOST'];

@Entity('contacts')
@Index(['projectId', 'status'])
@Index(['projectId', 'createdAt'])
@Index(['projectId', 'email'])
// `gin_trgm_ops` isn't expressible through `@Index()`'s column-list form, so these are created via raw SQL
// in their migration (B11.3.1) and only declared here — `synchronize: false` — so `db:migrate:check` knows
// they're intentional rather than reporting drift.
@Index('contact_name_trgm', { synchronize: false })
@Index('contact_email_trgm', { synchronize: false })
@Index('IDX_contacts_project_form', ['projectId', 'formKey'])
// CLONE-IMPORT-PLAN LF0.2: any one filled field makes a lead (migration 073).
@Check(
  'contact_has_identity',
  `"name" IS NOT NULL OR "email" IS NOT NULL OR "phone" IS NOT NULL OR "message" IS NOT NULL OR jsonb_array_length(COALESCE("fields", '[]'::jsonb)) > 0`,
)
export class ContactEntity extends BaseEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column({ type: 'text', nullable: true })
  name!: string | null;

  @Column({ type: 'citext', nullable: true })
  email!: string | null;

  @Column({ type: 'text', nullable: true })
  phone!: string | null;

  @Column({ type: 'text', nullable: true })
  message!: string | null;

  /** LF1.1: the latest submission's fields, in the form's order (each submission's are in its activity). */
  @Column({ type: 'jsonb', nullable: true })
  fields!: ContactField[] | null;

  /** LF1.1: the form the latest submission came through. */
  @Column({ type: 'text', nullable: true })
  formKey!: string | null;

  /** e.g. "contact-form:hero", "chat", "manual". */
  @Column()
  source!: string;

  /** CODE-EXPORT-PLAN CE4.5: the outside site (an exported copy) the latest message came from; null on our hosts. */
  @Column({ type: 'text', nullable: true })
  origin!: string | null;

  @Column({ type: 'enum', enum: CONTACT_STATUSES, default: 'NEW' })
  status!: ContactStatus;

  /** Timestamped lines, newest last. */
  @Column({ type: 'text', default: '' })
  notes!: string;

  @Column({ type: 'timestamptz', nullable: true })
  lastSubmissionAt!: Date | null;

  /** > 1 means the API's `Contact.returning` is true (B11.2.1). */
  @Column({ type: 'int', default: 1 })
  submissionCount!: number;

  /** EXPERIENCE-PLAN U7.1: the AI-drafted reply, ready to send in one tap. */
  @Column({ type: 'text', nullable: true })
  replyDraft!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  repliedAt!: Date | null;

  /** U8.11: marked as spam (hidden from the list; later messages from the same email/phone are too). */
  @Column({ type: 'timestamptz', nullable: true })
  spamAt!: Date | null;

  /** U7.2: when a review was asked for. */
  @Column({ type: 'timestamptz', nullable: true })
  reviewRequestedAt!: Date | null;

  /** U7.7: when the owner was nudged about this lead waiting for a reply. */
  @Column({ type: 'timestamptz', nullable: true })
  nudgedAt!: Date | null;
}
