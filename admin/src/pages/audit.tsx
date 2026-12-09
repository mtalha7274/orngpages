import type { AdminAuditRow } from '@repo/shared/admin';
import { auditColumns } from '@/components/columns';
import { ListView } from '@/components/list-view';
import { PageHeader } from '@/components/ui';

const ACTIONS = [
  'admin.login',
  'impersonation.start',
  'impersonation.end',
  'leads.view',
  'chat.view',
  'chat.file.view',
  'user.update',
  'user.suspend',
  'user.unsuspend',
  'user.delete',
  'credits.adjust',
  'ai.cap',
  'apps.enable',
  'apps.disable',
  'plan.free_grant',
  'plan.free_end',
  'plan.change',
  'plan.cancel_now',
  'project.takedown',
  'project.hard_delete',
];

export function AuditPage() {
  return (
    <>
      <PageHeader title="Audit log" subtitle="Everything done from this dashboard, append-only." />
      <ListView<AdminAuditRow>
        path="/audit"
        search="Reason, action or target id"
        rowKey={(row) => row.id}
        filters={[
          {
            name: 'action',
            label: 'Action',
            options: ACTIONS.map((value) => ({ value, label: value })),
          },
        ]}
        columns={auditColumns()}
      />
    </>
  );
}
