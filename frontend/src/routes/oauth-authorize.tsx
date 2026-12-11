import { PRODUCT_NAME } from '@repo/shared';
import { MCP_OPT_IN_SCOPES, type McpConsentView, type McpScope } from '@repo/shared/mcp';
import { ShieldCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { Button } from '@/components/ui/button';
import { useMcpConsent, useMcpConsentDecision } from '@/features/mcp/api';
import { leaveTo } from '@/features/mcp/leave';

/**
 * MCP-SERVER-PLAN 4.2: the consent page an AI tool sends the owner to. Shows the app, where it sends them back, the
 * permissions (each can be unticked; visitors' contacts are never ticked for them) and a project picker with
 * nothing picked. Allow or Deny sends the browser back to the app.
 */
export function Component() {
  const [searchParams] = useSearchParams();
  const requestId = searchParams.get('request');
  const consent = useMcpConsent(requestId);
  if (!requestId || consent.isError) {
    return (
      <Notice
        title="This link has expired"
        body="Go back to your AI tool and connect it again. The link works once, for ten minutes."
      />
    );
  }
  if (!consent.data) {
    return <FullPageSpinner />;
  }
  return <ConsentForm requestId={requestId} view={consent.data} />;
}

function ConsentForm({ requestId, view }: { requestId: string; view: McpConsentView }) {
  const decide = useMcpConsentDecision(requestId);
  const [scopes, setScopes] = useState<McpScope[]>(() =>
    view.scopes.map((s) => s.id).filter((id) => !MCP_OPT_IN_SCOPES.includes(id)),
  );
  // MCP-FIRST-PLAN MF3.4: the project the owner came from (the builder's connect card) is ticked; nothing else is.
  const [projectIds, setProjectIds] = useState<string[]>(() => view.preselectedProjectIds);
  const [allProjects, setAllProjects] = useState(false);
  const [leaving, setLeaving] = useState(false);
  if (leaving) {
    return <FullPageSpinner />;
  }
  const { client, available, projects, nonce } = view;

  const answer = (approve: boolean) => {
    decide.mutate(
      { nonce, approve, ...(approve ? { scopes, projectIds, allProjects } : {}) },
      {
        onSuccess: ({ redirectTo }) => {
          setLeaving(true);
          leaveTo(redirectTo);
        },
      },
    );
  };
  const canAllow =
    available && scopes.length > 0 && (allProjects || projectIds.length > 0) && !decide.isPending;

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-10">
      <div className="flex items-center gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border">
          <ShieldCheck className="size-5 text-muted-foreground" aria-hidden />
        </div>
        <div>
          <h1 className="text-xl leading-snug">
            {client.name} wants to connect to your {PRODUCT_NAME} account
          </h1>
          <p className="text-sm text-muted-foreground">
            {client.verified ? 'It' : 'An app we have not checked. It'} will send you back to{' '}
            <span className="font-medium text-foreground">{client.redirectHost}</span>.
          </p>
        </div>
      </div>

      {!available && (
        <p className="mt-6 rounded-lg border border-border bg-muted p-4 text-sm">
          Connecting AI tools isn&apos;t available for your account yet.
        </p>
      )}

      {available && (
        <>
          <h2 className="mt-8 text-base font-medium">It will be able to</h2>
          <ul className="mt-3 flex flex-col gap-2">
            {view.scopes.map((scope) => (
              <li key={scope.id}>
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-primary"
                    checked={scopes.includes(scope.id)}
                    onChange={(event) =>
                      setScopes((current) =>
                        event.target.checked
                          ? [...current, scope.id]
                          : current.filter((id) => id !== scope.id),
                      )
                    }
                  />
                  <span>{scope.label}</span>
                </label>
              </li>
            ))}
          </ul>

          <h2 className="mt-8 text-base font-medium">On these projects</h2>
          {projects.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              You have no projects yet. You can still connect and pick all projects.
            </p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {projects.map((project) => (
                <li key={project.id}>
                  <label className="flex items-center gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      disabled={allProjects}
                      checked={allProjects || projectIds.includes(project.id)}
                      onChange={(event) =>
                        setProjectIds((current) =>
                          event.target.checked
                            ? [...current, project.id]
                            : current.filter((id) => id !== project.id),
                        )
                      }
                    />
                    <span>
                      {project.name}
                      {project.sharedBy ? (
                        <span className="text-muted-foreground">
                          {' '}
                          · shared by {project.sharedBy}
                        </span>
                      ) : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <label className="mt-4 flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={allProjects}
              onChange={(event) => setAllProjects(event.target.checked)}
            />
            <span>
              {projects.some((project) => project.sharedBy)
                ? 'All my projects and those shared with me, including new ones'
                : 'All my projects, including new ones'}
            </span>
          </label>

          <p className="mt-8 text-sm text-muted-foreground">
            Changes it makes are saved in each project&apos;s history, so you can undo them. You can
            disconnect it any time in Account, Connected apps.
          </p>
        </>
      )}

      {decide.isError && (
        <p className="mt-4 flex items-center gap-2 text-sm text-destructive" role="alert">
          <TriangleAlert className="size-4" aria-hidden />
          That didn&apos;t work. Go back to your AI tool and connect it again.
        </p>
      )}

      <div className="mt-8 flex gap-3">
        {available && (
          <Button type="button" disabled={!canAllow} onClick={() => answer(true)}>
            Allow
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={decide.isPending}
          onClick={() => answer(false)}
        >
          Deny
        </Button>
      </div>
    </div>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-10">
      <h1 className="text-xl">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    </div>
  );
}
