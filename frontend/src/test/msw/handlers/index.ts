import type { RequestHandler } from 'msw';
import { assetHandlers } from './assets';
import { authHandlers } from './auth';
import { backendHandlers } from './backend';
import { billingHandlers } from './billing';
import { contactHandlers } from './contacts';
import { agentHandlers } from './agent';
import { domainHandlers } from './domains';
import { eventsHandlers } from './events';
import { mcpConnectHandlers } from './mcp-connect';
import { notificationHandlers } from './notifications';
import { platformHandlers } from './platform';
import { projectHandlers } from './projects';
import { publishHandlers } from './publish';

/** Stateful mock API used by unit tests. */
export const handlers: RequestHandler[] = [
  ...authHandlers,
  ...projectHandlers,
  ...assetHandlers,
  ...agentHandlers,
  ...publishHandlers,
  ...eventsHandlers,
  ...notificationHandlers,
  ...contactHandlers,
  ...domainHandlers,
  ...billingHandlers,
  ...mcpConnectHandlers,
  ...platformHandlers,
  ...backendHandlers,
];
