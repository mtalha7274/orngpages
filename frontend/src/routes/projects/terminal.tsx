import { TerminalPanel } from '@/features/terminal/TerminalPanel';
import { useProject } from '@/features/projects/use-project';

/** OPEN-SOURCE-PLAN OS5: the builder's Terminal (self-hosted only). Its own lazy chunk. */
export function Component() {
  const project = useProject();
  return <TerminalPanel project={project} />;
}
