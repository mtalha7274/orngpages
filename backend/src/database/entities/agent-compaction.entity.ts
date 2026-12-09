import { Column, Entity, Index } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';

export type CompactionTrigger = 'AUTO' | 'PRE_RUN' | 'MANUAL';
export const COMPACTION_TRIGGERS: CompactionTrigger[] = ['AUTO', 'PRE_RUN', 'MANUAL'];

/** Append-only history of a chat's summaries (AGENT-PLAN §7.3). The session points at the active one;
 * messages up to and including `throughMessageId` are represented by `summary` in the model's context. */
@Entity('agent_compactions')
@Index(['sessionId', 'createdAt'])
export class AgentCompactionEntity extends AppendOnlyEntity {
  @Column('uuid')
  sessionId!: string;

  @Column('text')
  throughMessageId!: string;

  @Column('timestamptz')
  throughCreatedAt!: Date;

  @Column('text')
  summary!: string;

  @Column({ type: 'enum', enum: COMPACTION_TRIGGERS })
  trigger!: CompactionTrigger;

  @Column('int')
  tokensBefore!: number;

  @Column('int')
  tokensAfter!: number;

  @Column('text')
  model!: string;
}
