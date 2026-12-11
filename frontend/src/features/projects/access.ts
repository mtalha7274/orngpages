import { hasProjectRight, type Project, type ProjectRight } from '@repo/shared';
import { useProject } from './use-project';

/**
 * TEAMS-PLAN TM1.5: what the person looking at the project may do. The owner may do everything (`access` is only on a
 * project someone else shared); the server checks every right again, this only hides what it would refuse.
 */
export function can(project: Pick<Project, 'access'>, right: ProjectRight): boolean {
  return hasProjectRight(project.access, right);
}

/** `can` for the open project. */
export function useCan(right: ProjectRight): boolean {
  return can(useProject(), right);
}

/** Who to ask for a right this person doesn't have: the owner's name, or "the owner". */
export function askOwner(project: Pick<Project, 'access'>): string {
  return project.access?.ownerName ?? 'the owner';
}

/** The panel's pages by address, and the right each needs beyond seeing the project. */
const PANEL_TAB_RIGHTS: Readonly<Record<string, ProjectRight>> = {
  contacts: 'customers',
  users: 'customers',
  files: 'customers',
  secrets: 'secrets',
  chatbot: 'owner',
  ai: 'owner',
};

/** Whether this person may open the panel page at `/projects/:id/<tab>`. */
export function canOpenPanelTab(project: Pick<Project, 'access'>, tab: string): boolean {
  return can(project, PANEL_TAB_RIGHTS[tab] ?? 'view');
}
