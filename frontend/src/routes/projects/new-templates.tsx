import { Navigate } from 'react-router';
import { useBuilderChat } from '@/features/auth/hooks';
import { TemplatesPage } from './templates';

/** PLAN-MODE-PLAN PM6: "Start from a template" before there's a project; one is made when a template is used.
 * MCP-FIRST-PLAN MF2.2: while the AI chat is off for this account, a new project instead. */
export function Component() {
  return useBuilderChat() ? (
    <TemplatesPage project={null} />
  ) : (
    <Navigate to="/onboarding/new" replace />
  );
}
