import type { AdminRun } from '@repo/shared/admin';
import { runColumns } from '@/components/columns';
import { ListView, YES_NO } from '@/components/list-view';
import { PageHeader } from '@/components/ui';

export function RunsPage() {
  return (
    <>
      <PageHeader
        title="Agent runs"
        subtitle="Every message the AI worked on: tokens, cost, credits and errors."
      />
      <ListView<AdminRun>
        path="/runs"
        search="Owner email or run id"
        rowKey={(row) => row.id}
        filters={[
          {
            name: 'status',
            label: 'Status',
            options: [
              'QUEUED',
              'RUNNING',
              'AWAITING_APPROVAL',
              'COMPLETED',
              'FAILED',
              'ABORTED',
              'INTERRUPTED',
              'CANCELLED',
            ].map((value) => ({ value, label: value.toLowerCase() })),
          },
          YES_NO('Errored', 'failed'),
          YES_NO('Near cost ceiling', 'nearCeiling'),
          YES_NO('By our team', 'impersonated'),
        ]}
        columns={runColumns()}
      />
    </>
  );
}
