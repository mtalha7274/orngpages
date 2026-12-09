import { Column, Entity, Index } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';

/** Who wrote the message: an automatic rule (`re1` to `re6`) or a person in the admin (`admin`). */
export type EngagementRuleId = 're1' | 're2' | 're3' | 're4' | 're5' | 're6' | 'admin';

/**
 * RE-ENGAGEMENT-PLAN RE0/RE9: one email we sent an owner to bring them back, automatic or personal. `key` is unique
 * per message (`re3:<project>:2`, `admin:<id>`), so a sweep that runs twice never sends twice. A holdout row is a
 * message we chose not to send, so the numbers can compare owners who got it with owners who didn't. Only
 * `clickedAt` changes after insert.
 */
@Entity('engagement_sends')
@Index('IDX_engagement_sends_user_sent', ['userId', 'sentAt'])
export class EngagementSendEntity extends AppendOnlyEntity {
  @Column('uuid')
  userId!: string;

  /** The site the message is about, when there is one. */
  @Column({ type: 'uuid', nullable: true })
  projectId!: string | null;

  @Column('text')
  rule!: EngagementRuleId;

  /** Which message of a sequence (RE3 sends 1, 2, 3); 1 for one-off messages. */
  @Column({ type: 'int', default: 1 })
  step!: number;

  @Column({ type: 'text', unique: true })
  key!: string;

  /** Counted but not sent: the owner is in the rule's 10% holdout. */
  @Column({ type: 'boolean', default: false })
  holdout!: boolean;

  @Column('text')
  subject!: string;

  /** A personal email's text, as written in the admin (automatic emails are rebuilt from their rule). */
  @Column({ type: 'text', nullable: true })
  body!: string | null;

  /** The sender name a personal email went out under. */
  @Column({ type: 'text', nullable: true })
  fromName!: string | null;

  /** The admin login that sent a personal email. */
  @Column({ type: 'text', nullable: true })
  sentBy!: string | null;

  /** Where the email's button leads (`/api/v1/engagement/c/:token` redirects here). */
  @Column({ type: 'text', nullable: true })
  targetUrl!: string | null;

  /** Random, unguessable: identifies the message in its click and unsubscribe links. */
  @Column({ type: 'text', unique: true })
  token!: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  sentAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  clickedAt!: Date | null;
}
