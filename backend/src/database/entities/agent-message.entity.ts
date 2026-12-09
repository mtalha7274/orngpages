import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { AgentSessionEntity } from './agent-session.entity';

export type AgentMessageRole = 'user' | 'assistant' | 'system';
export const AGENT_MESSAGE_ROLES: AgentMessageRole[] = ['user', 'assistant', 'system'];

/** One AI SDK `UIMessage` per row (AGENT-PLAN §4). The id is the `UIMessage` id: client-generated for user
 * messages, so the optimistic bubble and the stored row are the same message. Assistant rows are upserted
 * at every step so a crash loses at most one step. */
@Entity('agent_messages')
@Index(['sessionId', 'createdAt'])
@Index(['projectId', 'createdAt'])
export class AgentMessageEntity {
  @PrimaryColumn('text')
  id!: string;

  @Column('uuid')
  sessionId!: string;

  @ManyToOne(() => AgentSessionEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sessionId' })
  session!: AgentSessionEntity;

  @Column('uuid')
  projectId!: string;

  @Column('uuid', { nullable: true })
  runId!: string | null;

  @Column({ type: 'enum', enum: AGENT_MESSAGE_ROLES })
  role!: AgentMessageRole;

  @Column({ type: 'jsonb', default: [] })
  parts!: unknown[];

  @Column({ type: 'jsonb', default: {} })
  metadata!: Record<string, unknown>;

  /**
   * CHAT-ATTACHMENTS-PLAN FA4.1: a user message's text files, with their text (`StoredTextFileRow`). Never loaded
   * with the message (the metadata's `textFiles` carries them without text for the chat); read and written only
   * through `TextAttachmentsService`.
   */
  @Column({ type: 'jsonb', default: [], select: false, insert: false, update: false })
  textFiles!: unknown[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
