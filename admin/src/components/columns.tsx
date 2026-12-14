import type { AdminAuditRow, AdminLedgerRow, AdminProjectRow, AdminRun } from '@repo/shared/admin';
import type { MouseEvent } from 'react';
import { count, credits, dateTime, usdCost } from '@/lib/format';
import { RunStatusBadge, SiteStatusBadges } from './badges';
import { ChatLink, EntityLink } from './entity-link';
import { Badge, type Column } from './ui';

const stop = (event: MouseEvent) => event.stopPropagation();

export function runColumns({ withUser = true } = {}): Column<AdminRun>[] {
  return [
    { key: 'when', header: 'Queued', sort: 'queuedAt', render: (run) => dateTime(run.queuedAt) },
    ...(withUser
      ? [
          {
            key: 'user',
            header: 'Account',
            render: (run: AdminRun) => (
              <EntityLink kind="user" id={run.userId} onClick={stop} className="hover:underline">
                {run.email}
              </EntityLink>
            ),
          },
        ]
      : []),
    {
      key: 'site',
      header: 'Site',
      render: (run) => (
        <EntityLink kind="site" id={run.projectId} onClick={stop} className="hover:underline">
          {run.projectName ?? run.projectId.slice(0, 8)}
        </EntityLink>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (run) => (
        <span className="inline-flex flex-wrap gap-1">
          <RunStatusBadge status={run.status} />
          {run.impersonationId && <Badge tone="info">by our team</Badge>}
        </span>
      ),
    },
    {
      key: 'lane',
      header: 'Lane · model',
      render: (run) => (
        <span className="text-xs">
          {run.lane ?? '-'} · {run.model ?? '-'}
        </span>
      ),
    },
    {
      key: 'tokens',
      header: 'Tokens in / out',
      sort: 'inputTokens',
      align: 'right',
      render: (run) => `${count(run.inputTokens)} / ${count(run.outputTokens)}`,
    },
    {
      key: 'cost',
      header: 'Cost',
      sort: 'costUsd',
      align: 'right',
      render: (run) => usdCost(run.costUsd),
    },
    {
      key: 'credits',
      header: 'Credits',
      sort: 'credits',
      align: 'right',
      render: (run) => (
        <span title={run.creditStatus ?? undefined}>
          {credits(run.creditsMicros)}{' '}
          {run.creditStatus ? <span className="text-xs text-muted">{run.creditStatus}</span> : null}
        </span>
      ),
    },
    {
      key: 'outcome',
      header: 'Outcome',
      render: (run) => {
        const done = run.requests.filter((item) => item.status === 'done').length;
        return (
          <span
            className="inline-flex flex-wrap gap-1 text-xs"
            title={
              run.requests.map((item) => `${item.status}: ${item.title}`).join('\n') || undefined
            }
          >
            {run.outcome ?? '-'}
            {run.requests.length > 0 && (
              <span className="text-muted">
                {done}/{run.requests.length}
              </span>
            )}
            {run.corrected && <Badge tone="warn">corrected</Badge>}
          </span>
        );
      },
    },
    {
      key: 'error',
      header: 'Error',
      render: (run) =>
        run.error ? <span className="text-danger text-xs">{run.error}</span> : null,
    },
    {
      key: 'chat',
      header: '',
      render: (run) => <ChatLink sessionId={run.sessionId} onClick={stop} />,
    },
  ];
}

export function ledgerColumns({ withUser = true } = {}): Column<AdminLedgerRow>[] {
  return [
    { key: 'when', header: 'When', sort: 'createdAt', render: (row) => dateTime(row.createdAt) },
    ...(withUser
      ? [
          {
            key: 'user',
            header: 'Account',
            render: (row: AdminLedgerRow) => (
              <EntityLink kind="user" id={row.userId} className="hover:underline">
                {row.email}
              </EntityLink>
            ),
          },
        ]
      : []),
    { key: 'kind', header: 'Kind', render: (row) => <Badge>{row.kind}</Badge> },
    { key: 'bucket', header: 'Bucket', render: (row) => row.bucket },
    {
      key: 'delta',
      header: 'Change',
      sort: 'delta',
      align: 'right',
      render: (row) => (
        <span className={row.delta < 0 ? 'text-danger' : 'text-ok'}>
          {row.delta > 0 ? '+' : ''}
          {row.delta}
        </span>
      ),
    },
    {
      key: 'note',
      header: 'Note',
      render: (row) => <span className="text-xs">{row.note ?? ''}</span>,
    },
  ];
}

export function auditColumns(): Column<AdminAuditRow>[] {
  return [
    { key: 'when', header: 'When', sort: 'createdAt', render: (row) => dateTime(row.createdAt) },
    { key: 'action', header: 'Action', render: (row) => <Badge tone="info">{row.action}</Badge> },
    {
      key: 'target',
      header: 'Target',
      render: (row) =>
        row.targetId && (row.targetType === 'user' || row.targetType === 'subscription') ? (
          <EntityLink kind="user" id={row.targetId} className="font-mono text-xs hover:underline">
            {row.targetType} {row.targetId.slice(0, 8)}
          </EntityLink>
        ) : row.targetId && row.targetType === 'project' ? (
          <EntityLink kind="site" id={row.targetId} className="font-mono text-xs hover:underline">
            site {row.targetId.slice(0, 8)}
          </EntityLink>
        ) : row.targetId && row.targetType === 'bot' ? (
          <EntityLink kind="bot" id={row.targetId} className="font-mono text-xs hover:underline">
            bot {row.targetId.slice(0, 8)}
          </EntityLink>
        ) : row.targetId && row.targetType === 'session' ? (
          <EntityLink kind="chat" id={row.targetId} className="font-mono text-xs hover:underline">
            chat {row.targetId.slice(0, 8)}
          </EntityLink>
        ) : (
          <span className="text-xs text-muted">{row.targetType}</span>
        ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (row) => <span className="text-sm">{row.reason ?? ''}</span>,
    },
    {
      key: 'change',
      header: 'Change',
      render: (row) =>
        row.before || row.after ? (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted">before / after</summary>
            <pre className="bg-canvas mt-1 max-w-md overflow-auto rounded p-2 whitespace-pre-wrap">
              {JSON.stringify({ before: row.before, after: row.after }, null, 2)}
            </pre>
          </details>
        ) : null,
    },
    {
      key: 'ip',
      header: 'IP',
      render: (row) => <span className="font-mono text-xs">{row.ip ?? ''}</span>,
    },
  ];
}

export function siteColumns({ withOwner = true } = {}): Column<AdminProjectRow>[] {
  return [
    {
      key: 'name',
      header: 'Site',
      sort: 'name',
      render: (row) => (
        <div>
          <div className="font-medium">{row.name}</div>
          <div className="text-xs text-muted">{row.customDomain ?? row.slug}</div>
        </div>
      ),
    },
    ...(withOwner
      ? [
          {
            key: 'owner',
            header: 'Owner',
            render: (row: AdminProjectRow) => (
              <EntityLink kind="user" id={row.userId} onClick={stop} className="hover:underline">
                {row.ownerEmail}
              </EntityLink>
            ),
          },
        ]
      : []),
    {
      key: 'status',
      header: 'Status',
      sort: 'status',
      render: (row) => <SiteStatusBadges project={row} />,
    },
    {
      key: 'live',
      header: 'Live at',
      render: (row) =>
        row.liveUrl ? (
          <a
            href={row.liveUrl}
            target="_blank"
            rel="noreferrer"
            onClick={stop}
            className="text-xs text-slate underline decoration-pebble decoration-2 underline-offset-4 hover:decoration-slate"
          >
            {row.liveUrl.replace(/^https?:\/\//, '')}
          </a>
        ) : null,
    },
    {
      key: 'ai',
      header: 'AI cost 30d',
      sort: 'aiCost30d',
      align: 'right',
      render: (row) => usdCost(row.aiCost30dUsd),
    },
    {
      key: 'updated',
      header: 'Last edit',
      sort: 'updatedAt',
      render: (row) => dateTime(row.updatedAt),
    },
  ];
}
