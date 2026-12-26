import type {
  GitHubAccessHoldDto,
  GitHubBlockedHoldDto,
  GitHubConflictHoldDto,
  GitHubLinkStatus,
  GitHubPullDto,
  GitHubSecretHoldDto,
} from '@repo/shared';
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
  /** GC11.5: the same files changed here and on GitHub; the owner picks. */
  | 'conflict'
  /** GC11.6: a commit on GitHub can't come in; pushes wait so it isn't buried. */
  | 'pull_blocked'
  /** GC11.7: a commit changes who can see the app's data; it waits for the owner's yes. */
  | 'access_confirm'
  | 'unavailable';

/** CE1.19: what a held push waits for. `findings` are hashes of the matched values (`secret-hold.ts`), never values. */
export interface GitHubSecretHold extends GitHubSecretHoldDto {
  findings: string[];
}
/** GC11.5: with the content ids shown, so a choice is never applied to a file that changed since. */
export interface GitHubConflictHold extends GitHubConflictHoldDto {
  files: (GitHubConflictHoldDto['files'][number] & {
    ours: string | null;
    theirs: string | null;
  })[];
}
export type GitHubLinkHold =
  GitHubSecretHold | GitHubConflictHold | GitHubBlockedHoldDto | GitHubAccessHoldDto;

/**
 * GC11.5 to GC11.7: the owner's answers to what the commit `headSha` raised, kept together until it came in (one commit
 * can need several). Another commit on the branch starts over.
 */
export interface GitHubLinkDecision {
  headSha: string;
  /** Conflicts: the side picked, for the file as they saw it. */
  files?: Record<string, { choice: 'github' | 'ours'; ours: string | null }>;
  accessKey?: string;
  /** This project's version goes on top. */
  replace?: true;
}

/** GC11.1: a commit of ours that may have reached the branch without us hearing back. */
export interface GitHubPendingPush {
  sha: string;
  versionId: string;
  paths: string[];
}

/** CE5.1, GC11: one project kept in step with one repo. Keyed by the repo's id, so a rename only changes the name. */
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

  /** GC11.1: the last commit this project and the branch agreed on (pushed by us or pulled): the merge's base. */
  @Column({ type: 'text', nullable: true })
  syncedCommitSha!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  pendingPush!: GitHubPendingPush | null;

  @Column({ type: 'jsonb', nullable: true })
  decision!: GitHubLinkDecision | null;

  /** GC11.4: images that came in from the repo: path → content id and the asset they became. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  importedImages!: Record<string, { sha: string; url: string }>;

  /** GC11.8: what the last pull brought in, for the card. */
  @Column({ type: 'jsonb', nullable: true })
  lastPull!: GitHubPullDto | null;
}
