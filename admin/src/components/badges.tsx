import type { AdminProjectRow } from '@repo/shared/admin';
import { Badge, type Tone } from './ui';

const SUBSCRIPTION_TONE: Record<string, Tone> = {
  active: 'ok',
  trialing: 'ok',
  past_due: 'warn',
  canceled: 'neutral',
  unpaid: 'danger',
};

export function PlanBadge({
  plan,
  source,
  status,
}: {
  plan: string | null;
  source: string | null;
  status: string | null;
}) {
  if (!plan) {
    return <Badge>No plan</Badge>;
  }
  const live = status === 'active' || status === 'trialing';
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={live ? (source === 'manual' ? 'info' : 'ok') : 'neutral'}>
        {plan}
        {source === 'manual' ? ' · free' : ''}
      </Badge>
      {status && !live && <Badge tone={SUBSCRIPTION_TONE[status] ?? 'neutral'}>{status}</Badge>}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={SUBSCRIPTION_TONE[status] ?? 'neutral'}>{status}</Badge>;
}

export function SiteStatusBadges({ project }: { project: AdminProjectRow }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {project.deletedAt ? (
        <Badge tone="danger">deleted</Badge>
      ) : (
        <Badge tone={project.status === 'PUBLISHED' ? 'ok' : 'neutral'}>
          {project.status.toLowerCase()}
        </Badge>
      )}
      {project.unpublishReason === 'TAKEDOWN' && <Badge tone="danger">taken down</Badge>}
      {project.unpublishReason === 'SUSPENDED' && <Badge tone="warn">owner suspended</Badge>}
      {project.unpublishReason === 'SUBSCRIPTION_ENDED' && <Badge tone="warn">plan ended</Badge>}
    </span>
  );
}

export function RunStatusBadge({ status }: { status: string }) {
  const tone: Tone =
    status === 'COMPLETED'
      ? 'ok'
      : status === 'FAILED'
        ? 'danger'
        : status === 'RUNNING' || status === 'QUEUED'
          ? 'info'
          : 'neutral';
  return <Badge tone={tone}>{status.toLowerCase()}</Badge>;
}
