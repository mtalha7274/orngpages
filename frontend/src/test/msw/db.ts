import type { AuthSession, Page, Project } from '@repo/shared';
import type { Asset } from '@repo/shared/assets';
import type { AgentSession, ChangeSet, AgentUIMessage } from '@repo/shared/agent';
import type { Notification } from '@repo/shared/contacts';
import type { DomainConnection } from '@repo/shared/domains';
import type { Deployment } from '@repo/shared/publish';

/** The mock of the hosted `GET /billing/subscription` (its schema is the hosted product's, `@repo/shared/billing`). */
interface MockSubscription {
  status: 'none' | 'active' | 'trialing' | 'past_due' | 'canceled';
  entitled: boolean;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  graceEndsAt: string | null;
}

/** Extra bookkeeping the mock needs that isn't part of the wire schema (zod strips it on the client). */
export interface DeploymentRecord extends Deployment {
  contentVersionAtDeploy: number;
}

/** Extra bookkeeping for the mock's time-based status progression (F11), mirroring `advance()` in publish.ts. */
export interface DomainConnectionRecord extends DomainConnection {
  /** ms epoch of the last manual "Check now" call, for the 6/min throttle (B12.3.3). */
  lastManualCheckAt: number | null;
}

export interface PendingUpload {
  projectId: string;
  kind: Asset['kind'];
  mimeType: string;
  sizeBytes: number;
}

export interface MockDb {
  session: AuthSession | null;
  projects: Project[];
  pages: Record<string, Page>;
  assets: Record<string, Asset>;
  pendingUploads: Record<string, PendingUpload>;
  uploads: Record<string, string>;
  /** Chats per project (AGENT-PLAN §2.1). */
  chatSessions: Record<string, AgentSession[]>;
  /** Messages per chat, oldest first. */
  chatMessages: Record<string, AgentUIMessage[]>;
  /** Change sets per project, oldest first: only the last one may be reverted (F7.3.4). */
  changeSets: Record<string, ChangeSet[]>;
  /** Deployments per project, oldest first (F9). */
  deployments: Record<string, DeploymentRecord[]>;
  /** Notifications for the current user, newest first (F10.3). */
  notifications: Notification[];
  /** One domain connection per project (F11). */
  domains: Record<string, DomainConnectionRecord>;
  /** One subscription for the current (single) mock user (F12). */
  subscription: MockSubscription;
}

const STORAGE_KEY = 'orngpages-mock-db';

const DEFAULT_CONFIG = {
  persist: false,
  /** Paces a chat turn's SSE script like real typing (browser mock mode); instant in tests. */
  chatAnimated: false,
};

export const mockConfig = { ...DEFAULT_CONFIG };

function emptyDb(): MockDb {
  return {
    session: null,
    projects: [],
    pages: {},
    assets: {},
    pendingUploads: {},
    uploads: {},
    chatSessions: {},
    chatMessages: {},
    changeSets: {},
    deployments: {},
    notifications: [],
    domains: {},
    subscription: {
      status: 'none',
      entitled: false,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      graceEndsAt: null,
    },
  };
}

let db = emptyDb();

export function getMockDb(): MockDb {
  return db;
}

export function saveMockDb() {
  if (!mockConfig.persist) {
    return;
  }
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Storage full (large logo data URLs) or unavailable: the mock keeps working in memory.
  }
}

export function resetMockDb() {
  db = emptyDb();
  Object.assign(mockConfig, { ...DEFAULT_CONFIG });
}

/** Browser mock mode: keep state across reloads (per tab) and pace chat turns like the real AI would. */
export function enableMockPersistence() {
  Object.assign(mockConfig, {
    persist: true,
    chatAnimated: true,
  });
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored) {
      db = { ...emptyDb(), ...(JSON.parse(stored) as Partial<MockDb>) };
    }
  } catch {
    db = emptyDb();
  }
}

export function mockId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}
