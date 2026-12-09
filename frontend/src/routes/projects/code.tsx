import { CodeEditorPanel } from '@/features/code/CodeEditorPanel';
import { useProject } from '@/features/projects/use-project';

/** CODE-EXPORT-PLAN CE1.1: the builder's Code view. Its own lazy chunk, so the editor never weighs on the Dashboard. */
export function Component() {
  const project = useProject();
  return <CodeEditorPanel project={project} />;
}
