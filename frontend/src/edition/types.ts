import type { Project } from '@repo/shared';
import type { QueryClient } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';

/** What the out-of-credits card shows (a run stopped for credits). */
export interface OutOfCreditsProps {
  balanceMicros: number;
  welcomeWithheld?: boolean;
  debtMicros?: number;
  onContinue?: () => void;
  resumable?: boolean;
  /** TEAMS-PLAN TM4: set on a member's run: the credits are this owner's, so the card says to ask them. */
  ownerName?: string;
  /** TM4: the owner's monthly limit for this member is reached. */
  memberLimit?: boolean;
}

/** Plans and credits (hosted, OS0.2). Null in an edition without them: every owner may publish, nothing is metered. */
export interface BillingSlots {
  /** Under "Create your account": the welcome credits ("Start with 50 free credits. No card needed."). */
  signupPitch: string;
  /** Whether the owner can publish right now (`/billing/subscription`). */
  useEntitlement: () => { entitled: boolean; isLoading: boolean };
  /** The plan under the owner's name in the account menus ("Pro plan"). */
  usePlanLabel: () => string;
  /** The credit balance, while credits are enforced (`/billing/credits`); null data when unknown. */
  useCredits: () => { data: { total: number; enforced: boolean } | undefined };
  /** Banners and background syncs on every page. */
  RootExtras: ComponentType;
  /** The builder's plan banner. */
  BuilderBanner: ComponentType<{ project: Project }>;
  /** Under the chat's message box: a low balance. */
  ComposerNote: ComponentType;
  /** The account menu's Credits entry (a side menu, or in place on phones). */
  CreditsMenu: ComponentType<{ onTopUp: () => void; inline?: boolean }>;
  /** The Top up dialog the account menu opens. */
  TopUpDialog: ComponentType<{
    open: boolean;
    onOpenChange: (open: boolean) => void;
    returnTo: 'builder';
  }>;
  /** The chat card for a run stopped for credits. */
  OutOfCreditsCard: ComponentType<OutOfCreditsProps>;
}

/** Our marketing site's pieces on the core's public pages (hosted, OS0.5). */
export interface MarketingSlots {
  /** The public pages' header and footer (the help page uses them). */
  Header: ComponentType;
  Footer: ComponentType;
  /** Under the sign-in pages: Terms, Privacy, Pricing. */
  AuthFooterLinks: ComponentType;
  /** On the sign-up form: agreeing to our terms. */
  SignupTerms: ComponentType;
}

/**
 * Another way to start a project besides describing the business (hosted: a template, OPEN-SOURCE-PLAN OS2.5). It
 * shows in the sidebar, Search, the projects list and the new-project screen.
 */
export interface StartChoice {
  id: string;
  /** Its page's name in the sidebar, Search and the projects list's header ("Templates"). */
  label: string;
  /** The button on an empty projects list ("Start from a template"). */
  listLabel: string;
  /** The button on the new-project screen ("Use a template"). */
  startLabel: string;
  icon: LucideIcon;
  /** Where it opens: before the project exists (null, its own page under `/onboarding`), or for this project. */
  href: (projectId: string | null) => string;
  /** Whether this owner sees it. A hook: the edition never changes, so the same hooks run every render. */
  useShown: () => boolean;
}

/**
 * OPEN-SOURCE-PLAN OS1.3.7: what an edition adds to the core's dashboard. `@edition` resolves to
 * `edition/self-hosted.ts`, or to the module an edition package passes to `dashboardConfig` (`vite.config.ts`). `main.tsx` registers it (`setEdition`) before anything renders; core code reads `edition()` and never
 * imports `@edition` itself, so hosted pages can use core components without an import cycle.
 */
export interface DashboardEdition {
  name: 'self-hosted' | 'cloud';
  routes: {
    /** Under the root layout, beside the core's pages: the marketing site (its landing page as `index`), checkout.
     * Without an index route, `/` opens the projects. */
    root: (queryClient: QueryClient) => RouteObject[];
    /** In the sign-in look, signed in or not: report a site, unsubscribe, an admin's "Open as user". */
    auth: RouteObject[];
    /** Beside the projects list, signed in. */
    app: RouteObject[];
    /** Under `onboarding`, beside New project: a start choice's page before the project exists. */
    onboarding: (queryClient: QueryClient) => RouteObject[];
    /** Under `projects/:projectId`, outside the builder (Clone, a start choice's page). */
    project: RouteObject[];
    /** In the account look, signed in (Billing). */
    account: RouteObject[];
  };
  billing: BillingSlots | null;
  marketing: MarketingSlots | null;
  /** The projects list's "pick up where you left off" (re-engagement, hosted). */
  ProjectsNudge: ComponentType | null;
  /** Other ways to start a project (none self-hosted). */
  startChoices: StartChoice[];
  /**
   * TEAMS-PLAN TM1.5: the Team section in a project's settings (hosted): members and invites for the owner, Leave for
   * someone the project is shared with. None self-hosted: one owner per install.
   */
  ProjectTeam: ComponentType<{ project: Project }> | null;
}
