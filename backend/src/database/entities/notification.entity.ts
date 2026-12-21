import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { UserEntity } from './user.entity';

export type DbNotificationType =
  /** A message from a site's contact form (bell, email with the visitor as reply-to, push). */
  | 'NEW_LEAD'
  | 'DOMAIN_CONNECTED'
  | 'DOMAIN_BROKEN'
  | 'PUBLISH_FAILED'
  | 'PAYMENT_FAILED'
  | 'SUBSCRIPTION_LAPSED'
  | 'SUBSCRIPTION_ENDING_SOON'
  /** EXPERIENCE-PLAN U7.7's reply reminders: no longer made (the Leads tab is gone), and old rows stay out of the bell. */
  | 'LEAD_WAITING'
  /** DYNAMIC-SITES-PLAN DY3.7: a store order the owner should see (bell, email, push). */
  | 'NEW_ORDER'
  /** CODE-EXPORT-PLAN CE4.6: an exported form's posts are being turned away (at most one a day per reason). */
  | 'FORM_REFUSED'
  /** CODE-EXPORT-PLAN CE5.8: pushes to GitHub stopped (once per new problem; bell only, no email). */
  | 'GITHUB_SYNC_FAILED'
  /** EXTERNAL-BACKEND-PLAN EB6.2: a live app's Supabase is paused, gone, or open to strangers (once per problem). */
  | 'BACKEND_ALERT';
export const DB_NOTIFICATION_TYPES: DbNotificationType[] = [
  'NEW_LEAD',
  'DOMAIN_CONNECTED',
  'DOMAIN_BROKEN',
  'PUBLISH_FAILED',
  'PAYMENT_FAILED',
  'SUBSCRIPTION_LAPSED',
  'SUBSCRIPTION_ENDING_SOON',
  'LEAD_WAITING',
  'NEW_ORDER',
  'FORM_REFUSED',
  'GITHUB_SYNC_FAILED',
  'BACKEND_ALERT',
];

@Entity('notifications')
@Index(['userId', 'readAt'])
export class NotificationEntity extends AppendOnlyEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column('uuid', { nullable: true })
  projectId!: string | null;

  @Column({ type: 'enum', enum: DB_NOTIFICATION_TYPES })
  type!: DbNotificationType;

  @Column({ type: 'jsonb' })
  payload!: unknown;

  @Column({ type: 'timestamptz', nullable: true })
  readAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  emailSentAt!: Date | null;
}
