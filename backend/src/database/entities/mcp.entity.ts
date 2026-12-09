import type { McpScope } from '@repo/shared/mcp';
import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { AppendOnlyEntity, BaseEntity } from '../base.entity';
import { AgentSessionEntity } from './agent-session.entity';
import { ProjectEntity } from './project.entity';
import { UserEntity } from './user.entity';

/**
 * MCP-SERVER-PLAN 7: an app that asked to connect: registered by Dynamic Client Registration (`dcr`, a random
 * `clientId`), or known by its Client ID Metadata Document (`cimd`, the document's URL is the `clientId`).
 */
@Entity('mcp_clients')
export class McpClientEntity extends BaseEntity {
  @Index('UQ_mcp_clients_client_id', { unique: true })
  @Column('text')
  clientId!: string;

  @Column('text')
  kind!: 'dcr' | 'cimd';

  @Column('text')
  name!: string;

  @Column({ type: 'text', nullable: true })
  logoUri!: string | null;

  @Column({ type: 'text', nullable: true })
  clientUri!: string | null;

  @Column({ type: 'jsonb' })
  redirectUris!: string[];

  /** CIMD: when the metadata document was last fetched (it's refetched once its cache time is over). */
  @Column({ type: 'timestamptz', nullable: true })
  metadataFetchedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;
}

/** MCP-SERVER-PLAN 7: one connection the owner approved, what Connected apps lists. Revoking ends all its tokens. */
@Entity('mcp_grants')
@Index('IDX_mcp_grants_user', ['userId'])
export class McpGrantEntity extends BaseEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column('uuid')
  clientId!: string;

  @ManyToOne(() => McpClientEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'clientId' })
  client!: McpClientEntity;

  @Column({ type: 'text', array: true })
  scopes!: McpScope[];

  /** "All my projects, including new ones" (an explicit choice on the consent page); else `mcp_grant_projects`. */
  @Column({ type: 'boolean', default: false })
  allProjects!: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}

/** MCP-SERVER-PLAN 4.4: a project a connection may reach. Gone with the project, and when it's moved to another account. */
@Entity('mcp_grant_projects')
export class McpGrantProjectEntity {
  @PrimaryColumn('uuid')
  grantId!: string;

  @ManyToOne(() => McpGrantEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'grantId' })
  grant!: McpGrantEntity;

  @Index('IDX_mcp_grant_projects_project')
  @PrimaryColumn('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;
}

/**
 * MCP-SERVER-PLAN 4.2: an access or refresh token, stored only as its SHA-256. A refresh token is used once
 * (`usedAt`); presenting it again revokes its whole `familyId`.
 */
@Entity('mcp_tokens')
@Index('IDX_mcp_tokens_grant', ['grantId'])
@Index('IDX_mcp_tokens_family', ['familyId'])
export class McpTokenEntity extends BaseEntity {
  @Column('uuid')
  grantId!: string;

  @ManyToOne(() => McpGrantEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'grantId' })
  grant!: McpGrantEntity;

  @Column('text')
  kind!: 'access' | 'refresh';

  @Index('UQ_mcp_tokens_hash', { unique: true })
  @Column('bytea')
  tokenHash!: Buffer;

  @Column('uuid')
  familyId!: string;

  @Column('timestamptz')
  expiresAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}

/**
 * MCP-SERVER-PLAN 6.4: the audit of tool calls. Never file contents or arguments: there's no column for them. Kept
 * 90 days.
 */
@Entity('mcp_tool_calls')
@Index('IDX_mcp_tool_calls_user_created', ['userId', 'createdAt'])
@Index('IDX_mcp_tool_calls_grant', ['grantId'])
export class McpToolCallEntity extends AppendOnlyEntity {
  @Column('uuid')
  grantId!: string;

  @ManyToOne(() => McpGrantEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'grantId' })
  grant!: McpGrantEntity;

  @Column('uuid')
  userId!: string;

  /** Kept after the project is gone (an audit row); not a foreign key. */
  @Column({ type: 'uuid', nullable: true })
  projectId!: string | null;

  @Column('text')
  tool!: string;

  @Column('boolean')
  ok!: boolean;

  @Column({ type: 'text', nullable: true })
  errorCode!: string | null;

  @Column('int')
  durationMs!: number;
}

/** MCP-SERVER-PLAN MC10 (Q4): the builder chat a connection's messages go to on one project ("From Claude Code"). */
@Entity('mcp_builder_sessions')
export class McpBuilderSessionEntity {
  @PrimaryColumn('uuid')
  grantId!: string;

  @ManyToOne(() => McpGrantEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'grantId' })
  grant!: McpGrantEntity;

  @PrimaryColumn('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Index('IDX_mcp_builder_sessions_session')
  @Column('uuid')
  sessionId!: string;

  @ManyToOne(() => AgentSessionEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sessionId' })
  session!: AgentSessionEntity;
}
