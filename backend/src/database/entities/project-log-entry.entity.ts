import type { LogAuthor, LogKind } from '@repo/shared/mcp';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { McpGrantEntity } from './mcp.entity';
import { ProjectEntity } from './project.entity';

/**
 * MCP-FIRST-PLAN MF4 5.2: one entry in a project's shared log with the owner's connected AI. uuidv7 ids, so `id`
 * orders them in time. Gone with the project. An activity entry's `text`/`data` grow while one connection keeps
 * working (merged within 2 minutes); owner messages and answers get `readAt` once an app read them.
 */
@Entity('project_log_entries')
@Index('IDX_project_log_entries_project', ['projectId', 'id'])
export class ProjectLogEntryEntity extends AppendOnlyEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column('text')
  author!: LogAuthor;

  /** The connection that wrote it; null once that connection is deleted (`clientName` keeps its name). */
  @Column({ type: 'uuid', nullable: true })
  grantId!: string | null;

  @ManyToOne(() => McpGrantEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'grantId' })
  grant!: McpGrantEntity | null;

  @Column({ type: 'text', nullable: true })
  clientName!: string | null;

  /** TEAMS-PLAN TM1.3: the person who did it (null: the owner, or rows from before). */
  @Column('uuid', { nullable: true })
  actorUserId!: string | null;

  @Column('text')
  kind!: LogKind;

  @Column('text')
  text!: string;

  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  data!: Record<string, unknown>;

  @Column({ type: 'timestamptz', nullable: true })
  readAt!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  readByGrantId!: string | null;

  @ManyToOne(() => McpGrantEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'readByGrantId' })
  readByGrant!: McpGrantEntity | null;

  @Column({ type: 'text', nullable: true })
  readByClientName!: string | null;
}
