import type { McpConnectionDto } from '@repo/shared/mcp';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { SettingsSection } from '@/components/common/SettingsSection';
import { Button } from '@/components/ui/button';
import { useHasFeature } from '@/features/auth/hooks';
import { connectAiPath } from '@/features/onboarding/setup-paths';
import { useMcpConnections, useRevokeMcpConnection } from './api';

function since(iso: string | null): string {
  if (!iso) return 'not used yet';
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 2) return 'just now';
  if (minutes < 120) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function ConnectionRow({ connection }: { connection: McpConnectionDto }) {
  const revoke = useRevokeMcpConnection();
  return (
    <li className="flex flex-col gap-2 border-b border-border py-4 last:border-b-0">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-medium">{connection.appName}</p>
          <p className="text-sm text-muted-foreground">
            Connected {since(connection.createdAt)}, last used {since(connection.lastUsedAt)}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={revoke.isPending}
          onClick={() => {
            if (confirm(`Disconnect ${connection.appName}? It loses access at once.`)) {
              revoke.mutate(connection.id, { onSuccess: () => toast('Disconnected') });
            }
          }}
        >
          Revoke
        </Button>
      </div>
      <p className="text-sm">
        {connection.allProjects
          ? 'All projects, including new ones'
          : connection.projects.map((project) => project.name).join(', ') || 'No projects left'}
      </p>
      <ul className="list-disc pl-5 text-sm text-muted-foreground">
        {connection.scopes.map((scope) => (
          <li key={scope.id}>{scope.label}</li>
        ))}
      </ul>
    </li>
  );
}

/** MCP-SERVER-PLAN 4.2: Account → Connected apps, for accounts with the `mcp` feature. */
export function ConnectedAppsSection() {
  const enabled = useHasFeature('mcp');
  const connections = useMcpConnections(enabled);
  if (!enabled) return null;
  return (
    <SettingsSection
      id="connected-apps"
      title="Connected apps"
      description={
        <>
          AI tools you connected to work on your projects.{' '}
          <Link to="/help/connect-ai-tools" className="underline">
            How to connect one
          </Link>
        </>
      }
    >
      {connections.data && connections.data.connections.length === 0 && (
        <p className="text-sm text-muted-foreground">No apps are connected.</p>
      )}
      {connections.isError && (
        <p className="text-sm text-muted-foreground">
          Connected apps can&apos;t be shown right now.
        </p>
      )}
      {connections.data && connections.data.connections.length > 0 && (
        <ul>
          {connections.data.connections.map((connection) => (
            <ConnectionRow key={connection.id} connection={connection} />
          ))}
        </ul>
      )}
      {connections.data && (
        <Button asChild variant="outline" className="mt-4">
          <Link to={connectAiPath()}>
            {connections.data.connections.length > 0 ? 'Connect another app' : 'Connect an app'}
          </Link>
        </Button>
      )}
    </SettingsSection>
  );
}
