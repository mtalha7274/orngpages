import type { DataExportItem } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { InlineError } from '@/components/common/InlineError';
import { SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/toast';
import { useSupabase } from '@/features/backend/OnSupabase';
import { DATA_EXPORT_ANCHOR, dataExportQuery, downloadDataFile } from './api';

const UNIT: Record<DataExportItem['kind'], [string, string]> = {
  leads: ['lead', 'leads'],
  orders: ['order', 'orders'],
  users: ['account', 'accounts'],
  collection: ['row', 'rows'],
  log: ['entry', 'entries'],
};

function countText(item: DataExportItem): string {
  const [one, many] = UNIT[item.kind];
  return `${item.count.toLocaleString()} ${item.count === 1 ? one : many}`;
}

/**
 * CODE-EXPORT-PLAN CE6.1: one quiet list of everything the project holds (leads, orders, each table, accounts), each
 * as CSV and, where it fits, JSON. Rows with nothing in them aren't listed.
 */
export function DataExportSettings({ projectId }: { projectId: string }) {
  const query = useQuery(dataExportQuery(projectId));
  const supabase = useSupabase(projectId);
  const [busy, setBusy] = useState<string | null>(null);

  const download = async (path: string, filename: string) => {
    setBusy(path);
    try {
      await downloadDataFile(path, filename);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The download didn't start.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsGroup
      id={DATA_EXPORT_ANCHOR}
      title="Download your data"
      description="Your leads, orders, tables and accounts as spreadsheets (CSV) or JSON. The site's code downloads from the Code view."
    >
      {query.isError ? (
        <div className="px-4 py-3.5">
          <InlineError message="Your data didn't load." onRetry={() => void query.refetch()} />
        </div>
      ) : query.isPending ? (
        <p className="px-4 py-3.5 text-[13px] text-muted-foreground">Loading…</p>
      ) : query.data.items.length === 0 ? (
        <p className="px-4 py-3.5 text-[13px] text-muted-foreground">
          {supabase
            ? 'Nothing to download here yet. Leads and your own lists show up once you have some.'
            : 'Nothing to download yet. Leads, orders and records show up here once you have some.'}
        </p>
      ) : (
        query.data.items.map((item) => (
          <SettingRow key={item.id} label={item.label} layout="beside">
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground tabular-nums">{countText(item)}</span>
              <div className="flex gap-1">
                {item.downloads.map(({ format, path, filename }) => (
                  <Button
                    key={format}
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy !== null}
                    aria-label={`Download ${item.label} as ${format.toUpperCase()}`}
                    onClick={() => void download(path, filename)}
                  >
                    {busy === path && <LoaderCircle aria-hidden className="animate-spin" />}
                    {format.toUpperCase()}
                  </Button>
                ))}
              </div>
            </div>
          </SettingRow>
        ))
      )}
      {supabase && (
        <SettingRow
          label="Your app’s data"
          description="Accounts, tables and files your app keeps are on Supabase. Download them there."
          layout="beside"
        >
          <Button asChild size="xs" variant="outline">
            <a href={supabase.dashboardUrl} target="_blank" rel="noreferrer">
              Open Supabase
            </a>
          </Button>
        </SettingRow>
      )}
    </SettingsGroup>
  );
}
