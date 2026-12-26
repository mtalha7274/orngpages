import { Injectable } from '@nestjs/common';
import {
  type CreditAction,
  creditsLabel,
  creditsToMicros,
  MIN_CREDITS_TO_START,
  refundDebtMessage,
  WELCOME_WITHHELD_MESSAGE,
} from '@repo/shared/plans';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Credits } from '../../../edition/ports';
import { AiUsageService } from '../../../ai/ai-usage.service';
import { AgentRunEntity, CodeVersionEntity, UserEntity } from '../../../database/entities';
import { type AgentWriter, type RunToolState } from '../../tools/ai-sdk-adapter';
import { type Lane, buildAction } from '../lanes';
import { FIRST_BUILD_SCOPE, runBudgetUsd } from '../first-build-policy';
import { writeText } from './shared';

/** PRICING-UPDATED-PLAN Z4: what this run holds, what it was charged (its real AI cost) and where it stands. Amounts
 * are micro-dollars (1 credit = 10,000). */
export interface RunCharge {
  action: CreditAction;
  heldMicros: number;
  chargedMicros: number;
  balance: number;
  ok: boolean;
  /** Z11: set when the run was refused because a chargeback debt is owed. */
  debtMicros?: number;
  /** ADMIN-PLAN A4.3: our team is signed in as the owner; their runs are on us. */
  free: boolean;
  status: 'pending' | 'charged' | 'not_charged' | 'free';
  settled: boolean;
  /** This run builds a never-finished site (L2.1): the first-build notes and the `build` cap. */
  firstBuild: boolean;
  /** TEAMS-PLAN TM4: refused because the owner's monthly limit for this member is reached. */
  memberLimit?: boolean;
}

const sentenceStart = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** How a run ended, for its charge: errors and timeouts are free; the rest pays its real cost (Z3.3). */
export type RunEnd = 'done' | 'failed';

/** P2.6: keeps a section/page job small (its cap is a third of a redesign's). */
export const SECTION_SCOPE_NOTE =
  "(This is a section or page job, not a redesign. Add or change only what the owner asked for: keep the theme, the other sections and the other pages exactly as they are, match the site's existing style, and write only the files you need, in one batch.)";

/** Versions that mean the site was really built or edited (a migration or revert alone leaves the blank starter). */
export const BUILT_SOURCES = ['AI', 'OWNER', 'TEMPLATE', 'IMPORT'] as const;

/** PRODUCT-REVIEW §2.1: The charge and settle stages: the job's credits held before any model call, raised on a hand-off, settled at the real cost when the run ends. */
@Injectable()
export class RunCharging {
  /** PRICING-PLAN P2.6: section/page jobs get a scoped context; set per run while it executes. */
  readonly scopes = new Map<string, 'section' | 'redesign'>();

  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    @InjectRepository(CodeVersionEntity)
    private readonly codeVersions: Repository<CodeVersionEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly credits: Credits,
    private readonly usage: AiUsageService,
  ) {}

  /** P2.6: a section/page job works like a small edit in the build lane: scoped files, and only what was asked. */
  applyScope(run: AgentRunEntity, charge: RunCharge, notes: string[]): void {
    if (charge.action === 'build' && !notes.includes(FIRST_BUILD_SCOPE)) {
      notes.push(FIRST_BUILD_SCOPE);
    }
    if (charge.action !== 'section' && charge.action !== 'redesign') {
      return;
    }
    this.scopes.set(run.id, charge.action);
    if (charge.action === 'section' && !notes.includes(SECTION_SCOPE_NOTE)) {
      notes.push(SECTION_SCOPE_NOTE);
    }
  }

  async siteNeverBuilt(projectId: string): Promise<boolean> {
    return !(await this.codeVersions.exists({
      where: { projectId, source: In([...BUILT_SOURCES]) },
    }));
  }

  /** PRICING-UPDATED-PLAN Z4.1: the kind of job this message is, with its cap held. `ok: false` means the balance
   * is under the minimum to start and nothing was held. */
  async startCharge(
    run: AgentRunEntity,
    lane: Lane,
    question: boolean,
    text: string,
    pointed: boolean,
    firstBuildPending = false,
  ): Promise<RunCharge> {
    let action: CreditAction;
    let firstBuild = false;
    if (lane === 'quick' && question) {
      // Questions (Z0.3).
      action = 'ask';
    } else if (lane === 'build') {
      // L2.1: the first build never finished (stopped, interrupted, failed or left broken), so this run builds the
      // whole site.
      firstBuild = firstBuildPending || (await this.siteNeverBuilt(run.projectId));
      action = firstBuild ? 'build' : buildAction({ text, pointed });
    } else {
      action = 'quick';
    }
    const free = Boolean(run.impersonationId);
    const held = await this.credits.hold(run.userId, run.id, action, { free });
    const charge: RunCharge = {
      action,
      heldMicros: held.ok ? held.heldMicros : 0,
      chargedMicros: 0,
      balance: held.balance,
      ok: held.ok,
      debtMicros: held.ok ? undefined : held.debtMicros,
      memberLimit: held.ok ? undefined : held.memberLimit,
      free,
      status: free ? 'free' : 'pending',
      settled: false,
      firstBuild,
    };
    await this.runs.update(run.id, {
      creditAction: action,
      heldMicros: charge.heldMicros,
      creditStatus: held.ok ? charge.status : 'not_charged',
    });
    return charge;
  }

  /** The run's spending follows its charge: what it holds is its budget, and a run paid from the balance holds more as
   * it spends (BUILDER-QUALITY-PLAN BQ0.4, OFFER-PLAN OF5.3: no per-job limit, welcome credits included; only the
   * balance). Set again after a hand-off. */
  applyBudget(run: AgentRunEntity, charge: RunCharge, state: RunToolState): void {
    state.firstBuild = charge.action === 'build';
    const paid = !charge.free && this.credits.enforced;
    state.budgetUsd = runBudgetUsd(charge.action, paid ? charge.heldMicros : null);
    state.holdMore = paid ? () => this.holdMore(run, charge, state) : null;
  }

  private async holdMore(
    run: AgentRunEntity,
    charge: RunCharge,
    state: RunToolState,
  ): Promise<'more' | 'empty'> {
    const before = charge.heldMicros;
    // The watchdog took this run for dead and gave its hold back: nothing more is held for it.
    if (!(await this.runs.existsBy({ id: run.id, creditStatus: 'pending' }))) {
      return 'empty';
    }
    charge.heldMicros = await this.credits.extendHold(
      run.userId,
      run.id,
      charge.action,
      before,
      Number.POSITIVE_INFINITY,
    );
    state.budgetUsd = runBudgetUsd(charge.action, charge.heldMicros);
    if (charge.heldMicros === before) {
      return 'empty';
    }
    await this.runs.update(run.id, { heldMicros: charge.heldMicros });
    return 'more';
  }

  /** Z3.4: a hand-off to a bigger job raises the hold to that job's starting hold. Never refused: the job already
   * started. */
  async reprice(run: AgentRunEntity, charge: RunCharge, action: CreditAction): Promise<void> {
    charge.action = action;
    if (!charge.free) {
      charge.heldMicros = await this.credits.raiseHold(
        run.userId,
        run.id,
        action,
        charge.heldMicros,
      );
    }
    await this.runs.update(run.id, { creditAction: action, heldMicros: charge.heldMicros });
  }

  /** Z4.2: the hold goes back and the run's real AI cost is charged (nothing when it failed). Runs once. */
  async settleCharge(run: AgentRunEntity, charge: RunCharge, end: RunEnd): Promise<void> {
    if (charge.settled || !charge.ok) {
      return;
    }
    charge.settled = true;
    if (charge.free) {
      await this.runs.update(run.id, { creditStatus: 'free' });
      return;
    }
    const cost = end === 'failed' ? 0 : await this.usage.runCostMicros(run.id);
    // BQ0.4 / OFFER-PLAN OF5.3: no job has a charge limit; the balance does (the never-negative rule covers a call
    // that costs more than what's left).
    const settled = await this.credits.settle(run.userId, run.id, cost);
    charge.chargedMicros = settled.chargedMicros;
    charge.balance = settled.balance;
    charge.status = end === 'failed' ? 'not_charged' : 'charged';
    // Not over a run the watchdog settled first (`RunHolds`).
    await this.runs.update(
      { id: run.id, creditStatus: 'pending' },
      {
        creditStatus: charge.status,
        chargedMicros: settled.chargedMicros,
        overflowMicros: settled.overflowMicros,
      },
    );
  }

  /** Z4.4: what the run used, once it's settled ("This used 0.4 credits"). Nothing shows while it runs (Z0.8). Same
   * part id, so the settled state replaces the pending one. */
  writeCredits(writer: AgentWriter, run: AgentRunEntity, charge: RunCharge): void {
    writer.write({
      type: 'data-credits',
      id: `credits-${run.id}`,
      data: {
        action: charge.action,
        state:
          charge.status === 'not_charged' ? 'not_charged' : charge.settled ? 'charged' : 'pending',
        usedMicros: charge.chargedMicros,
        balanceMicros: charge.balance,
      },
    });
  }

  /** P4.1: the balance is under the minimum to start. Nothing ran and nothing was charged. SIGNUP-ABUSE-PLAN S1.3: an
   * account whose welcome credits were held back is told why, not just "out of credits". Z11: so is one that owes a
   * chargeback debt. */
  async writeOutOfCredits(
    writer: AgentWriter,
    run: AgentRunEntity,
    charge: RunCharge,
  ): Promise<void> {
    const ownerName = await this.memberRunOwner(run);
    if (ownerName !== null) {
      // TEAMS-PLAN TM4: a member works on the owner's credits: they ask the owner, never buy, and never see the
      // owner's balance or debt.
      writeText(
        writer,
        charge.memberLimit
          ? `${sentenceStart(ownerName)} set a monthly limit for your work here, and it's reached for this month. Ask ${ownerName} to raise it. Nothing was charged.`
          : `${sentenceStart(ownerName)}'s account is out of credits for AI changes. Ask ${ownerName} to top up and I'll get straight to it. Nothing was charged.`,
      );
      writer.write({
        type: 'data-card',
        id: `card-credits-${run.id}`,
        data: {
          kind: 'out_of_credits',
          action: charge.action,
          neededMicros: creditsToMicros(MIN_CREDITS_TO_START),
          balanceMicros: 0,
          ownerName,
          ...(charge.memberLimit ? { memberLimit: true } : {}),
        },
      });
      return;
    }
    if (charge.debtMicros) {
      writeText(
        writer,
        `${refundDebtMessage(charge.debtMicros)} Until then, AI changes are paused; you can still edit your site yourself. Nothing was charged.`,
      );
      writer.write({
        type: 'data-card',
        id: `card-credits-${run.id}`,
        data: {
          kind: 'out_of_credits',
          action: charge.action,
          neededMicros: creditsToMicros(MIN_CREDITS_TO_START),
          balanceMicros: charge.balance,
          debtMicros: charge.debtMicros,
        },
      });
      return;
    }
    const welcomeWithheld = await this.credits.welcomeWithheld(run.userId);
    writeText(
      writer,
      welcomeWithheld
        ? `${WELCOME_WITHHELD_MESSAGE} Nothing was charged.`
        : `You're out of credits (you have ${creditsLabel(charge.balance)}). Top up or upgrade and I'll get straight to it. Nothing was charged.`,
    );
    writer.write({
      type: 'data-card',
      id: `card-credits-${run.id}`,
      data: {
        kind: 'out_of_credits',
        action: charge.action,
        neededMicros: creditsToMicros(MIN_CREDITS_TO_START),
        balanceMicros: charge.balance,
        welcomeWithheld,
      },
    });
  }

  /** BUILDER-QUALITY-PLAN BQ0.4: the balance ran out partway through the job. Its work is saved; the card offers a top
   * up, then Continue, which picks the job up where it stopped. */
  async writeRanOut(writer: AgentWriter, run: AgentRunEntity, charge: RunCharge): Promise<void> {
    const ownerName = await this.memberRunOwner(run);
    writer.write({
      type: 'data-card',
      id: `card-credits-${run.id}`,
      data: {
        kind: 'out_of_credits',
        action: charge.action,
        neededMicros: creditsToMicros(MIN_CREDITS_TO_START),
        // TM4: a member doesn't see the owner's balance.
        balanceMicros: ownerName === null ? charge.balance : 0,
        resumable: true,
        ...(ownerName === null ? {} : { ownerName }),
      },
    });
  }

  /** TEAMS-PLAN TM4: the owner's name when someone else (a member) started this run on the owner's credits. */
  private async memberRunOwner(run: AgentRunEntity): Promise<string | null> {
    if (!run.actorUserId || run.actorUserId === run.userId) return null;
    const owner = await this.users.findOne({
      where: { id: run.userId },
      select: { id: true, name: true },
    });
    return owner?.name?.trim() || 'the owner';
  }

  /** The run is over: its scope goes. */
  forget(runId: string): void {
    this.scopes.delete(runId);
  }
}
