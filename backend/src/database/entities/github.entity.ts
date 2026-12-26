import type { GitHubLinkStatus } from '@repo/shared';
import { Column, type ColumnOptions, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';
import { UserEntity } from './user.entity';

/** GitHub's numeric ids (installations, repos, users) as `bigint`, read back as numbers (they stay below 2^53). */
const githubIdColumn: ColumnOptions = {
  type: 'bigint',
  transformer: { to: (value: number) => value, from: (value: string | number) => Number(value) },
};

/**
 * CODE-EXPORT-PLAN CE5.1: a GitHub account or organisation where the user installed our GitHub App and can reach it
 * (from `GET /user/installations` with their own token, or the `installation.created` webhook after an approval).
 */
@Entity('github_installations')
@Index('UQ_github_installations_user_installation', ['userId', 'installationId'], {
  unique: true,
})
export class GitHubInstallationEntity extends BaseEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Index('IDX_github_installations_installation')
  @Column(githubIdColumn)
  installationId!: number;

  @Column('text')
  accountLogin!: string;

  @Column('text')
  accountType!: 'User' | 'Organization';

  @Column({ type: 'timestamptz', nullable: true })
  suspendedAt!: Date | null;
}

/**
 * CE5.1: the user's GitHub authorisation (user-to-server token), sealed with the site secrets' master keys
 * (`site-secrets.crypto.ts`, additional data `github:<userId>:<keyVersion>`). Used to list the user's own repos,
 * create one, and revoke the grant when the account is deleted. Never sent to the browser.
 */
@Entity('github_user_tokens')
export class GitHubUserTokenEntity extends BaseEntity {
  @Index('UQ_github_user_tokens_user', { unique: true })
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Index('IDX_github_user_tokens_github_user')
  @Column(githubIdColumn)
  githubUserId!: number;

  @Column('text')
  githubLogin!: string;

  @Column('text')
  keyVersion!: string;

  @Column('bytea')
  iv!: Buffer;

  @Column('bytea')
  ciphertext!: Buffer;

  @Column('bytea')
  authTag!: Buffer;

  /** When the refresh token runs out (6 months); after it the user connects again. */
  @Column({ type: 'timestamptz', nullable: true })
  refreshExpiresAt!: Date | null;
}

/** Why a link is paused or failing (CE5.8, CE5.10, CE5.12). */
export type GitHubLinkErrorCode =
  | 'plan'
  | 'access_lost'
  | 'suspended'
  | 'app_removed'
  | 'repo_removed'
  | 'repo_deleted'
  | 'repo_archived'
  | 'branch_protected'
  | 'permission'
  | 'too_large'
  /** GITHUB-CONNECT-PLAN GC7.1: GitHub's push protection found what looks like a secret in a file. */
  | 'secret_blocked'
  /** CE1.19: the repo is public and files look like they contain a secret key; the push waits for the owner's yes. */
  | 'public_secret'
  | 'unavailable';

/** CE1.19: what a held push waits for. `findings` are hashes of the matched values (`secret-hold.ts`), never values. */
export interface GitHubSecretHold {
  kind: 'public_secret';
  /** Stands for exactly these findings; the owner's yes carries it. */
  key: string;
  files: string[];
  findings: string[];
}
export type GitHubLinkHold = GitHubSecretHold;

/** CE5.1: one project pushed one way into one repo. Keyed by the repo's id, so a rename only changes the name. */
@Entity('project_github_links')
export class ProjectGitHubLinkEntity extends BaseEntity {
  @Index('UQ_project_github_links_project', { unique: true })
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  /** The user who linked it; a project moved to another account loses the link (CE5.10). */
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  /** CE5.12: whose push access is checked before each push. */
  @Column(githubIdColumn)
  githubUserId!: number;

  @Column('text')
  githubLogin!: string;

  @Index('IDX_project_github_links_installation')
  @Column(githubIdColumn)
  installationId!: number;

  @Index('IDX_project_github_links_repo')
  @Column(githubIdColumn)
  repoId!: number;

  @Column('text')
  repoFullName!: string;

  @Column('text')
  defaultBranch!: string;

  @Column({ type: 'boolean', default: true })
  private!: boolean;

  @Column({ type: 'text', default: 'active' })
  status!: GitHubLinkStatus;

  @Column({ type: 'text', nullable: true })
  errorCode!: GitHubLinkErrorCode | null;

  @Column({ type: 'text', nullable: true })
  lastError!: string | null;

  /** CE5.8: the error the owner was last notified about (one notification per new error). */
  @Column({ type: 'text', nullable: true })
  notifiedErrorCode!: string | null;

  @Column('uuid', { nullable: true })
  lastPushedVersionId!: string | null;

  @Column({ type: 'text', nullable: true })
  lastCommitSha!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastPushedAt!: Date | null;

  /** CE5.4: the paths our last push wrote; only these are ever deleted from the repo. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  lastPushedPaths!: string[];

  /** CE5.12: when the linking user's push access was last confirmed (rechecked after an hour). */
  @Column({ type: 'timestamptz', nullable: true })
  accessCheckedAt!: Date | null;

  /** What the push waits for the owner to decide (CE1.19); null when nothing. */
  @Column({ type: 'jsonb', nullable: true })
  hold!: GitHubLinkHold | null;

  /** CE1.19: hashes of the secret-looking values the owner let into this public repo. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  confirmedSecrets!: string[];
}
