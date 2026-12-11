import type { DashboardEdition } from './types';

/** OPEN-SOURCE-PLAN OS1.3.7: a self-hosted install's dashboard: the core's pages only. */
export const EDITION: DashboardEdition = {
  name: 'self-hosted',
  routes: { root: () => [], auth: [], app: [], onboarding: () => [], project: [], account: [] },
  billing: null,
  marketing: null,
  ProjectsNudge: null,
  startChoices: [],
  ProjectTeam: null,
};
