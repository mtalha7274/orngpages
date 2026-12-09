import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { UserEntity } from './user.entity';

/** EXPERIENCE-PLAN U5.3: a browser or installed app that gets push notifications for new leads. */
@Entity('push_subscriptions')
export class PushSubscriptionEntity extends BaseEntity {
  @Index('IDX_push_subscriptions_user')
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Index('IDX_push_subscriptions_endpoint', { unique: true })
  @Column('text')
  endpoint!: string;

  @Column('text')
  p256dh!: string;

  @Column('text')
  auth!: string;
}
