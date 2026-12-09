import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { ContactEntity } from './contact.entity';
import { ACTORS, type Actor } from './enums';

export type ContactActivityType =
  'SUBMISSION' | 'CREATED' | 'UPDATED' | 'STATUS_CHANGED' | 'NOTE_ADDED';
export const CONTACT_ACTIVITY_TYPES: ContactActivityType[] = [
  'SUBMISSION',
  'CREATED',
  'UPDATED',
  'STATUS_CHANGED',
  'NOTE_ADDED',
];

@Entity('contact_activities')
@Index(['contactId', 'createdAt'])
export class ContactActivityEntity extends AppendOnlyEntity {
  @Column('uuid')
  contactId!: string;

  @ManyToOne(() => ContactEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'contactId' })
  contact!: ContactEntity;

  @Column({ type: 'enum', enum: CONTACT_ACTIVITY_TYPES })
  type!: ContactActivityType;

  @Column({ type: 'enum', enum: ACTORS })
  actor!: Actor;

  @Column({ type: 'jsonb' })
  data!: unknown;
}
