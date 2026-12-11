import { normalizeEmail } from '@repo/shared';
import { Global, Injectable, Module } from '@nestjs/common';
import { installFactsText } from '../agent/prompts/system-prompt';
import { TerminalModule } from '../terminal/terminal.module';
import { OwnerOnlyAccess } from '../auth/owner-only-access';
import type { Edition } from './edition';
import {
  AccountDeletionHooks,
  EditionInfo,
  type ClonePrepared,
  CloneStage,
  Credits,
  type FixedChargeResult,
  type HoldResult,
  type Paywall,
  PlanPricing,
  PreviewChat,
  ProjectAccess,
  ProjectTeamEvents,
  PublishSafety,
  type ReportLink,
  type SettleResult,
  type SignupClearance,
  SignupChecks,
} from './ports';

/** OS1.3: a self-hosted owner pays their AI provider directly: nothing is held, charged or refused. */
@Injectable()
export class UnmeteredCredits extends Credits {
  readonly enforced = false;

  welcomeWithheld(): Promise<boolean> {
    return Promise.resolve(false);
  }

  hold(): Promise<HoldResult> {
    return Promise.resolve({ ok: true, heldMicros: 0, balance: 0 });
  }

  raiseHold(): Promise<number> {
    return Promise.resolve(0);
  }

  extendHold(): Promise<number> {
    return Promise.resolve(0);
  }

  settle(): Promise<SettleResult> {
    return Promise.resolve({ chargedMicros: 0, overflowMicros: 0, balance: 0 });
  }

  chargeFixed(): Promise<FixedChargeResult> {
    return Promise.resolve({ ok: true, chargedMicros: 0 });
  }

  settleAppEmails(): Promise<{ charged: number; absorbed: number; debt: number }> {
    return Promise.resolve({ charged: 0, absorbed: 0, debt: 0 });
  }

  canAnswer(): Promise<boolean> {
    return Promise.resolve(true);
  }

  chargeUsage(): Promise<{ chargedMicros: number; overflowMicros: number }> {
    return Promise.resolve({ chargedMicros: 0, overflowMicros: 0 });
  }
}

/** OS1.3: a single-owner install (OS1.1) has no strangers to check and no welcome credits. */
@Injectable()
export class OpenSignupChecks extends SignupChecks {
  check(input: { email: string }): Promise<SignupClearance> {
    return Promise.resolve({ emailNormalized: normalizeEmail(input.email), ipHash: null });
  }

  afterSignup(): Promise<void> {
    return Promise.resolve();
  }

  onVerified(): Promise<void> {
    return Promise.resolve();
  }
}

/** OS1.3: a self-hosted owner publishes their own sites; no scam check, no "Report abuse" link. */
@Injectable()
export class OpenPublishing extends PublishSafety {
  checkPublish(): Promise<void> {
    return Promise.resolve();
  }

  reportLink(): Promise<ReportLink | undefined> {
    return Promise.resolve(undefined);
  }
}

/** OS1.3: nothing outside the account's own rows and sites to clean up. */
@Injectable()
export class NoAccountDeletionHooks extends AccountDeletionHooks {
  prepare(): Promise<() => Promise<void>> {
    return Promise.resolve(() => Promise.resolve());
  }
}

/** TEAMS-PLAN TM6: a single-owner install shares no project, so nothing happens to anyone on a delete or move. */
@Injectable()
export class NoProjectTeamEvents extends ProjectTeamEvents {
  deleted(): Promise<void> {
    return Promise.resolve();
  }

  movedInTx(): Promise<() => Promise<void>> {
    return Promise.resolve(() => Promise.resolve());
  }

  memberPublished(): Promise<void> {
    return Promise.resolve();
  }
}

/** OS1.3: cloning a website is the hosted product's (OS0.5). */
@Injectable()
export class NoCloneStage extends CloneStage {
  prepare(): Promise<ClonePrepared | null> {
    return Promise.resolve(null);
  }
}

/** OS1.3: OrngBot is the hosted product's (OS0.5); a self-hosted preview shows no popup. */
@Injectable()
export class NoPreviewChat extends PreviewChat {
  botFor(): Promise<{ publicId: string } | null> {
    return Promise.resolve(null);
  }

  handle(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

/** Every port with its self-hosted default. */
@Injectable()
export class NoPlanPricing extends PlanPricing {
  priceList(): string {
    return installFactsText();
  }

  paywall(): Paywall | null {
    return null;
  }

  netPerCreditUsd(): number {
    return 0;
  }

  configSummary(): Record<string, string | number> {
    return {};
  }
}

@Global()
@Module({
  providers: [
    { provide: Credits, useClass: UnmeteredCredits },
    { provide: SignupChecks, useClass: OpenSignupChecks },
    { provide: PublishSafety, useClass: OpenPublishing },
    { provide: AccountDeletionHooks, useClass: NoAccountDeletionHooks },
    { provide: CloneStage, useClass: NoCloneStage },
    { provide: PreviewChat, useClass: NoPreviewChat },
    { provide: PlanPricing, useClass: NoPlanPricing },
    // TEAMS-PLAN TM1: a single-owner install: the owner and nobody else.
    { provide: ProjectAccess, useClass: OwnerOnlyAccess },
    { provide: ProjectTeamEvents, useClass: NoProjectTeamEvents },
    {
      provide: EditionInfo,
      useValue: { name: 'self-hosted', paymentsMode: () => 'off' } satisfies EditionInfo,
    },
  ],
  exports: [
    Credits,
    SignupChecks,
    PublishSafety,
    AccountDeletionHooks,
    CloneStage,
    PreviewChat,
    PlanPricing,
    ProjectAccess,
    ProjectTeamEvents,
    EditionInfo,
  ],
})
export class SelfHostedPortsModule {}

export const SELF_HOSTED: Edition = {
  name: 'self-hosted',
  ports: { module: SelfHostedPortsModule },
  // OPEN-SOURCE-PLAN OS5: the Terminal, self-hosted only (on unless TERMINAL_ENABLED=false).
  api: [TerminalModule],
  worker: [],
  sites: [],
};
