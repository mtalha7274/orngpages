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
} from 'typeorm';
import { uuidv7 } from 'uuidv7';
import type { AppEnv } from './app-record.entity';
import { ProjectEntity } from './project.entity';

/**
 * DYNAMIC-SITES-PLAN §5.1, DY4.6: payment events already handled, so a webhook Stripe sends again (or one replayed by
 * someone else) changes nothing. Written in the same transaction as the order change. App role (RLS).
 */
@Entity('app_payment_events')
@Check('app_payment_events_env', `"env" IN ('live', 'preview')`)
@Index('IDX_app_payment_events_event', ['provider', 'eventId'], { unique: true })
export class AppPaymentEventEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_app_payment_events_project' })
  project!: ProjectEntity;

  @Column({ type: 'text' })
  env!: AppEnv;

  @Column({ type: 'text' })
  provider!: 'stripe';

  @Column({ type: 'text' })
  eventId!: string;

  @Column({ type: 'text' })
  type!: string;

  @Column('uuid', { nullable: true })
  orderId!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}
