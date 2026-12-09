import { Code2, Globe, Layers } from 'lucide-react';
import { LensSwitcher, type LensSwitcherItem } from './LensSwitcher';

/** The builder's main area: the project's preview, its code (CODE-EXPORT-PLAN CE1.1), or its settings and Cloud panel. */
export type BuilderView = 'preview' | 'code' | 'manage';

interface ViewToggleProps {
  projectId: string;
  view: BuilderView;
  /** CE9.2: false when the server has the Code view turned off (`project.codeView`). */
  showCode?: boolean;
}

/** Preview, Code and More (the project's settings and Cloud panel), none of which takes the owner out of the builder,
 * as the lens switcher (phones get the same one with Chat first, MobileLayout). */
export function ViewToggle({ projectId, view, showCode = true }: ViewToggleProps) {
  const all: LensSwitcherItem<BuilderView>[] = [
    {
      value: 'preview',
      label: 'Preview',
      hint: 'Preview',
      to: `/projects/${projectId}`,
      Icon: Globe,
    },
    { value: 'code', label: 'Code', hint: 'Code', to: `/projects/${projectId}/code`, Icon: Code2 },
    {
      value: 'manage',
      label: 'More',
      hint: 'More: domain, settings and Cloud',
      to: `/projects/${projectId}/settings`,
      Icon: Layers,
    },
  ];
  const items = showCode ? all : all.filter((item) => item.value !== 'code');
  return <LensSwitcher items={items} value={view} label="View" />;
}
