import type { ReactNode } from 'react';
import { PageHeader } from '@/components/common/PageHeader';

interface PlannedScreenProps {
  title: string;
  /** Plan task that builds the real screen. */
  task: string;
  children?: ReactNode;
}

/** Scaffold for routes whose screens are built in later phases. */
export function PlannedScreen({ title, task, children }: PlannedScreenProps) {
  return (
    <div className="space-y-4 p-4">
      <PageHeader title={title} />
      <p className="text-sm text-muted-foreground">This screen is coming soon ({task}).</p>
      {children}
    </div>
  );
}
