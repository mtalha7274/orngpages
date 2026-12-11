import type { RequirementResult } from '@repo/shared/app';
import type { ModelTier, PlanItemStatus } from '@repo/shared/agent';
import type { CreditAction } from '@repo/shared/plans';
import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, BeforeInsert } from 'typeorm';
import { microsColumn } from '../micros-column';
import { uuidv7 } from 'uuidv7';

export type RunStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'AWAITING_APPROVAL'
  | 'COMPLETED'
  | 'FAILED'
  | 'ABORTED'
  | 'INTERRUPTED'
  | 'CANCELLED';
export const RUN_STATUSES: RunStatus[] = [
  'QUEUED',
  'RUNNING',
  'AWAITING_APPROVAL',
  'COMPLETED',
  'FAILED',
  'ABORTED',
  'INTERRUPTED',
  'CANCELLED',
];

export interface RunErrorInfo {
  code: string;
  message: string;
  retryable: boolean;
}

/** A pending approval the run stopped on (A5.8): the tool call to execute if the owner says yes. */
export interface PendingApproval {
  toolCallId: string;
  toolName: string;
  input: unknown;
  assistantMessageId: string;
  /** Set on the continuation run once the owner has answered. */
  approved?: boolean;
}

/** CHAT-BUILDER-PLAN Y1.2: how a turn ended, set by the runner when it finishes. */
export type RunOutcomeLabel =
  | 'done'
  | 'partly_done'
  | 'no_change'
  | 'answered'
  | 'asked'
  | 'awaiting_approval'
  | 'failed'
  | 'cut_off'
  | 'out_of_credits'
  | 'stopped';

/** FOLLOW-THROUGH-PLAN T2.4: one thing the owner asked for, as the router split the message, and where it ended. */
export interface RunFeatureIntent {
  feature: string;
  strength: 'explicit' | 'implied';
  status: 'ready' | 'needs_plan' | 'needs_beta' | 'not_built' | 'order_form';
  evidence: string;
  /** `added`: set up; `missed`: ready and asked for, not set up; `offered`: a chip; `told`: the honest line. */
  outcome: 'added' | 'missed' | 'offered' | 'told';
}

export interface RunRequestItem {
  id: string;
  title: string;
  lane: 'quick' | 'build' | 'ask';
  status: PlanItemStatus;
}

/** One agent run: everything the AI does in response to one owner message (plus whatever they steer in
 * while it runs). The unique partial index on `RUNNING` is the per-project edit lock (AGENT-PLAN §1). */
@Entity('agent_runs')
@Index(['projectId', 'status', 'queuedAt'])
@Index('agent_run_one_running_per_project', ['projectId'], {
  unique: true,
  where: `"status" = 'RUNNING'`,
})
export class AgentRunEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  sessionId!: string;

  @Column('uuid')
  projectId!: string;

  @Column('uuid')
  userId!: string;

  /** TEAMS-PLAN TM1.3: the person who did it (null: the owner, or rows from before). */
  @Column('uuid', { nullable: true })
  actorUserId!: string | null;

  @Column('text')
  triggerMessageId!: string;

  @Column({ type: 'enum', enum: RUN_STATUSES, default: 'QUEUED' })
  status!: RunStatus;

  @Index({ unique: true, where: '"idempotencyKey" IS NOT NULL' })
  @Column({ type: 'text', nullable: true })
  idempotencyKey!: string | null;

  @Column({ type: 'text', default: 'UTC' })
  clientTimezone!: string;

  @Column({ type: 'text', nullable: true })
  model!: string | null;

  @Column({ type: 'text' })
  promptVersion!: string;

  @Column({ type: 'int', default: 0 })
  stepCount!: number;

  /** Provider requests, retries and fallback calls included (AI-COST-PLAN Q1.4). */
  @Column({ type: 'int', default: 0 })
  requests!: number;

  /** AI-COST-PLAN Q2.1: `quick`, `build` or `ask`; a run that switched to build mid-turn says `build`. */
  @Column({ type: 'text', nullable: true })
  lane!: string | null;

  /** How the lane was picked: `rules`, `classifier`, `switch` (the model asked for the build lane) or `default`. */
  @Column({ type: 'text', nullable: true })
  laneSource!: string | null;

  @Column({ type: 'int', default: 0 })
  inputTokens!: number;

  @Column({ type: 'int', default: 0 })
  outputTokens!: number;

  @Column({ type: 'int', default: 0 })
  cachedTokens!: number;

  @Column({ type: 'numeric', precision: 10, scale: 6, default: 0 })
  costUsd!: string;

  /** PRICING-UPDATED-PLAN Z4: the kind of job (`quick` / `section` / `redesign` / `build` / `ask`), what it held
   * and was charged (micro-dollars: its real AI cost), what the balance couldn't cover, and how it settled:
   * `pending`, `charged`, `not_charged` (it failed), `refunded` or `free` (our team ran it). */
  @Column({ type: 'text', nullable: true })
  creditAction!: CreditAction | null;

  @Column(microsColumn())
  heldMicros!: number;

  @Column(microsColumn())
  chargedMicros!: number;

  @Column(microsColumn())
  overflowMicros!: number;

  @Column({ type: 'text', nullable: true })
  creditStatus!: 'pending' | 'charged' | 'not_charged' | 'refunded' | 'free' | null;

  /** ADMIN-PLAN A4.3: started by our team during "Open as user" (the `admin_actions` row); never charged. */
  @Column('uuid', { nullable: true })
  impersonationId!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  error!: RunErrorInfo | null;

  @Column({ type: 'jsonb', nullable: true })
  pendingApproval!: PendingApproval | null;

  @Column({ type: 'timestamptz', nullable: true })
  heartbeatAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  queuedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;

  /** CHAT-BUILDER-PLAN Y1.2: how the turn ended. */
  @Column({ type: 'text', nullable: true })
  outcome!: RunOutcomeLabel | null;

  /** FOLLOW-THROUGH-PLAN T2.4: the owner's requests (multi-part messages only), so a follow-up can finish them. */
  @Column({ type: 'jsonb', nullable: true })
  requestItems!: RunRequestItem[] | null;

  /** APP-INTENT-PLAN AD8: features the owner asked for this turn, what code decided, and what happened. */
  @Column({ type: 'jsonb', nullable: true })
  featureIntent!: RunFeatureIntent[] | null;

  @Column({ type: 'jsonb', nullable: true })
  requirementResults!: RequirementResult[] | null;

  /** CHAT-BUILDER-PLAN Y1.3: the owner's next message said this turn missed something ("why didn't you…"). */
  @Column({ type: 'timestamptz', nullable: true })
  correctedAt!: Date | null;

  /** CHAT-BUILDER-PLAN Y1.4: when the owner first saw the site change in this turn (time to first visible change). */
  @Column({ type: 'timestamptz', nullable: true })
  firstChangeAt!: Date | null;

  /** AI-SETTINGS-PLAN AM2: the model the owner picked for this turn (continuations keep it). */
  @Column({ type: 'text', default: 'fast' })
  modelTier!: ModelTier;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}
