import type { AccountProduct, ProjectRight, SignupSource, SiteManifest } from '@repo/shared';
import type { AppDefinition } from '@repo/shared/app';
import type { CreditAction } from '@repo/shared/plans';
import type { Request, Response } from 'express';
import type { EntityManager } from 'typeorm';
import type { AgentWriter } from '../agent/tools/ai-sdk-adapter';
import type { AgentRunEntity, CreditWallet, ProjectEntity } from '../database/entities';

export type HoldResult =
  | { ok: true; heldMicros: number; balance: number }
  | {
      ok: false;
      balance: number;
      debtMicros?: number;
      /** TEAMS-PLAN TM4: a member's run, refused because the owner's monthly limit for them is reached. */
      memberLimit?: true;
    };

export interface SettleResult {
  chargedMicros: number;
  overflowMicros: number;
  balance: number;
}

export type FixedChargeResult =
  { ok: true; chargedMicros: number } | { ok: false; balance: number; debtMicros?: number };

/**
 * OPEN-SOURCE-PLAN OS1.3: AI work paid in credits (hosted, `credits/credits.service.ts`). A self-hosted owner pays
 * their AI provider directly, so the default (`UnmeteredCredits`) holds and charges nothing and never refuses. The
 * methods are the ones core code calls; see `CreditsService` for what each does when credits are on.
 */
export abstract class Credits {
  abstract readonly enforced: boolean;
  abstract welcomeWithheld(userId: string): Promise<boolean>;
  abstract hold(
    userId: string,
    runId: string,
    action: CreditAction,
    options?: { free?: boolean },
  ): Promise<HoldResult>;
  abstract raiseHold(
    userId: string,
    runId: string,
    action: CreditAction,
    heldMicros: number,
  ): Promise<number>;
  abstract extendHold(
    userId: string,
    runId: string,
    action: CreditAction,
    heldMicros: number,
    limitMicros?: number,
  ): Promise<number>;
  abstract settle(
    userId: string,
    runId: string,
    costMicros: number,
    capMicros?: number,
  ): Promise<SettleResult>;
  abstract chargeFixed(
    manager: EntityManager,
    userId: string,
    micros: number,
    note: string,
    options?: { free?: boolean },
  ): Promise<FixedChargeResult>;
  abstract settleAppEmails(
    manager: EntityManager,
    userId: string,
    input: { emails: number; graceLeft: number; note: string },
  ): Promise<{ charged: number; absorbed: number; debt: number }>;
  abstract canAnswer(userId: string, minMicros: number, wallet?: CreditWallet): Promise<boolean>;
  abstract chargeUsage(
    manager: EntityManager,
    userId: string,
    costMicros: number,
    note: string,
    wallet: CreditWallet,
    kind: 'assistant' | 'app_ai',
  ): Promise<{ chargedMicros: number; overflowMicros: number }>;
}

/** What a sign-up cleared: the address as stored and the network's hash (null when unknown or unchecked). */
export interface SignupClearance {
  emailNormalized: string;
  ipHash: string | null;
}

/**
 * OPEN-SOURCE-PLAN OS1.3: checks before an account exists (hosted: Turnstile, per-network limits, disposable domains,
 * MX; `signup-guard/`) and the welcome credits once its email is verified. A self-hosted install takes one owner
 * (OS1.1), so the default only normalizes the address.
 */
export abstract class SignupChecks {
  /** Throws an HTTP error (with a code from `AUTH_ERROR_CODES`) when the sign-up is refused. */
  abstract check(
    input: { email: string; turnstileToken?: string },
    ip: string | null,
    options?: { provenInbox?: boolean; product?: AccountProduct },
  ): Promise<SignupClearance>;
  /** After the account is made, with what `check` returned and where the visitor came from, when the page sent it. */
  abstract afterSignup(
    userId: string,
    email: string,
    clearance: SignupClearance,
    source?: SignupSource,
  ): Promise<void>;
  /** The account's email is verified (by its link or by Google). */
  abstract onVerified(userId: string): Promise<void>;
}

/** What a publish hands the safety check: the build it's about to queue. */
export interface PublishBuild {
  manifest: SiteManifest | null;
  pages: Record<string, string>;
  app: AppDefinition | null;
  files: ReadonlyMap<string, string>;
}

/** Where a site's "Report abuse" link goes, and whether every page gets it or store pages only. */
export interface ReportLink {
  url: string;
  everyPage: boolean;
}

/**
 * OPEN-SOURCE-PLAN OS1.3: the scam check at publish and the "Report abuse" link (hosted, SECURITY-FIXES-PLAN SF1, SF2;
 * `safety/`). A self-hosted owner publishes their own sites: the default lets every publish through, with no link.
 */
export abstract class PublishSafety {
  /** Throws when the publish must not go live (held or blocked). */
  abstract checkPublish(project: ProjectEntity, build: PublishBuild): Promise<void>;
  abstract reportLink(
    project: Pick<ProjectEntity, 'userId'>,
    host: string,
  ): Promise<ReportLink | undefined>;
}

/**
 * OPEN-SOURCE-PLAN OS1.3: hosted work around deleting an account (cancelling its subscription, removing its bots'
 * files). `prepare` runs before the account's sites are retired and its rows deleted; what it returns runs after.
 * Self-hosted has none.
 */
export abstract class AccountDeletionHooks {
  abstract prepare(userId: string): Promise<() => Promise<void>>;
}

export type ClonePrepared =
  | { kind: 'refused'; url: string; text: string }
  /** The copy is saved and the first build is done: the run ends here, with no model call. */
  | { kind: 'copied'; url: string; text: string };

/**
 * OPEN-SOURCE-PLAN OS1.3: a first build copied from another website by code (hosted, CLONE-IMPORT-PLAN CN7;
 * `site-clone/`). Null when the project isn't a clone, which is always so self-hosted.
 */
export abstract class CloneStage {
  abstract prepare(params: {
    run: AgentRunEntity;
    project: ProjectEntity;
    writer: AgentWriter;
  }): Promise<ClonePrepared | null>;
}

/**
 * OPEN-SOURCE-PLAN OS1.3: the chat popup in the builder's preview, answered by the preview host itself (hosted:
 * OrngBot's bot for the project, ORNGBOT-PARTNER-PLAN PK2; `assistant/preview-bot.service.ts`). Self-hosted, the
 * preview shows no popup.
 */
export abstract class PreviewChat {
  /** The project's bot while its chat is on and shown, else null. */
  abstract botFor(
    project: Pick<ProjectEntity, 'id' | 'capabilities'>,
  ): Promise<{ publicId: string } | null>;
  /** Answers the popup's `/_bot/*` requests; false for any other path. */
  abstract handle(project: ProjectEntity, req: Request, res: Response): Promise<boolean>;
}

/** The tag a preview's pages get for the popup, like a live render's. */
export function previewChatScriptTag(bot: { publicId: string }): string {
  return `<script src="/_bot/v1.js" defer data-orngpages-bot="${bot.publicId}"></script>`;
}

/** The Publish paywall's lines: shown when an account on Free asks to publish past its live-site limit. */
export interface Paywall {
  priceLabel: string;
  features: string[];
}

/**
 * OPEN-SOURCE-PLAN OS0.16: the hosted product's prices, where the core shows them (hosted:
 * `cloud/billing/plan-pricing.ts`, from `@repo/billing`). Self-hosted nothing is for sale: the agent says so,
 * there's no paywall, and the admin's reports count no revenue.
 */
export abstract class PlanPricing {
  /** What the agent may say about plans and prices (the quick lane's `{{PRICES}}`). */
  abstract priceList(): string;
  /** The paywall card's lines, or null when there's nothing to buy. */
  abstract paywall(): Paywall | null;
  /** Net revenue per credit charged, for the admin's credits report (0 when credits aren't sold). */
  abstract netPerCreditUsd(): number;
  /** The plans and credits lines on the admin's System page (none self-hosted). */
  abstract configSummary(): Record<string, string | number>;
}

/** OPEN-SOURCE-PLAN OS1.3: which edition is running, for the few core places that list hosted features (the admin's
 * Features page hides `hostedOnly` ones self-hosted). */
export abstract class EditionInfo {
  abstract readonly name: 'self-hosted' | 'cloud';
  /** The admin's header: whether payments are off, Paddle's sandbox (test) or live (OS1.3.8). */
  abstract paymentsMode(): 'off' | 'test' | 'live';
}

/** TEAMS-PLAN TM6 (§8): a project moving to another account, in the move's transaction. */
export interface ProjectMove {
  projectId: string;
  fromUserId: string;
  toUserId: string;
  /** The sender asked to stay on as a developer, and the recipient left it ticked. */
  keepSender: boolean;
}

/**
 * TEAMS-PLAN TM6 (§7, §8): what the people a project is shared with go through when it's deleted or moved (hosted;
 * self-hosted has no members, so nothing). `deleted` runs after a project is deleted; `movedInTx` runs inside the
 * transfer's transaction (refusing aborts the move) and returns what runs once it commits.
 */
export abstract class ProjectTeamEvents {
  abstract deleted(project: ProjectEntity): Promise<void>;
  abstract movedInTx(manager: EntityManager, move: ProjectMove): Promise<() => Promise<void>>;
  /** TEAMS-PLAN TM7 (§9 S9): a member's publish went live; the owner hears about it (once a day at most). */
  abstract memberPublished(project: ProjectEntity, actorUserId: string): Promise<void>;
}

/** TEAMS-PLAN TM1: what one person may do in one project. */
export interface ProjectGrant {
  project: ProjectEntity;
  /** The person this grant is for. */
  userId: string;
  /** True for the project's owner (every right). */
  owner: boolean;
  rights: ReadonlySet<ProjectRight>;
  /** The owner's name, for a person who isn't the owner ("Shared by …"); null for the owner. */
  ownerName: string | null;
}

/**
 * TEAMS-PLAN TM1 (TM0.1): the only way a signed-in person's request turns a project id into a project. The core's
 * default (`OwnerOnlyAccess`) lets the owner do everything and nobody else anything, as a single-owner install needs;
 * the hosted product adds the people an owner shares a project with. Checked on every request, never cached, so a
 * removed person's next request is refused.
 */
export abstract class ProjectAccess {
  /** The person's grant on the project, or null when they can't see it (missing, deleted, someone else's, not
   * shared). */
  abstract grant(userId: string, projectId: string): Promise<ProjectGrant | null>;
  /** The live projects someone else owns that this person can see, newest first. */
  abstract shared(userId: string): Promise<ProjectGrant[]>;
  /** The people besides the owner who see the project now (paused ones not), for its live updates (TM1.4). */
  abstract members(projectId: string): Promise<string[]>;
  /**
   * TEAMS-PLAN TM8.4 (§10): for a person on the project's team while the team is paused (the owner's plan has none
   * now), the owner's name, so the page says whom to ask instead of "not found". Null for everyone else, and always
   * on a single-owner install.
   */
  paused(_userId: string, _projectId: string): Promise<{ ownerName: string | null } | null> {
    return Promise.resolve(null);
  }
}
