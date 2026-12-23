import type { BackendOverviewDto } from '@repo/shared/backend';
import { useEffect } from 'react';
import { SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { StatusPill } from '@/components/common/StatusPill';
import { Skeleton } from '@/components/ui/skeleton';
import { formatExactTime } from '@/features/agent/format-time';
import { cn } from '@/lib/utils';
import { accessLines } from './AccessList';

/** How much there was last time: the lines of each table, the functions, and whether sign-in was set up. */
interface Shape {
  tables: number[];
  functions: number;
  signIn: boolean;
}

const USUAL: Shape = { tables: [3, 3], functions: 0, signIn: true };
const keyOf = (projectId: string) => `backend-shape:${projectId}`;

function readShape(projectId: string): Shape {
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(projectId)) ?? 'null') as Shape | null;
    return kept && Array.isArray(kept.tables) ? { ...USUAL, ...kept } : USUAL;
  } catch {
    return USUAL;
  }
}

/** Kept in this browser, so the next first load is drawn at the size it will have. Numbers only. */
export function useKeepShape(projectId: string, now: BackendOverviewDto['now']): void {
  useEffect(() => {
    if (!now) return;
    const shape: Shape = {
      tables: now.access.slice(0, 40).map((row) => accessLines(row).length),
      functions: Math.min(now.functions.length, 40),
      signIn: (now.signIn.methods ?? []).length > 0,
    };
    try {
      localStorage.setItem(keyOf(projectId), JSON.stringify(shape));
    } catch {
      // Private mode: the next first load is drawn at the usual size.
    }
  }, [projectId, now]);
}

/** A line of text that isn't here yet: a bar in an empty line of the text's own style, so it takes the same room. */
function Words({ className, text }: { className: string; text: string }) {
  return (
    <span className={text}>
      &#8203;
      <Skeleton
        className={cn('inline-block h-2.5 max-w-full rounded-full align-middle', className)}
      />
    </span>
  );
}

const NOON = '2026-12-23T12:00:00.000Z';
const NAMES = ['w-20', 'w-28', 'w-16'];
const WHO = ['w-36', 'w-44', 'w-40'];

/** The Supabase page's sections before Supabase has answered: the same titles, cards and rows, with the words to come. */
export function OverviewSkeleton({ projectId }: { projectId: string }) {
  const { tables, functions, signIn } = readShape(projectId);
  const rows = [
    'How visitors sign in',
    ...(signIn ? ['Emails to visitors'] : []),
    'New accounts',
    'Accounts',
  ];
  return (
    <>
      <output className="sr-only">Loading</output>
      <SettingsGroup id="access" title="Who can see what">
        <div className="px-4 py-4">
          {tables.length === 0 ? (
            <Words className="w-64" text="text-[13px]" />
          ) : (
            <div className="flex flex-col gap-3.5">
              {tables.map((lines, table) => (
                // oxlint-disable-next-line react/no-array-index-key -- a drawing: the rows have no names yet
                <div key={table} className="flex flex-col gap-1">
                  <Words className={NAMES[table % NAMES.length]!} text="text-[13px] font-medium" />
                  <div className="flex flex-col gap-y-0.5">
                    {Array.from({ length: lines }, (_, line) => (
                      <div key={line} className="grid grid-cols-[minmax(0,9rem)_1fr] gap-x-3">
                        <Words className="w-14" text="text-xs" />
                        <Words className={WHO[(table + line) % WHO.length]!} text="text-xs" />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingsGroup>
      {functions > 0 && (
        <SettingsGroup id="functions" title="Functions">
          {Array.from({ length: functions }, (_, row) => (
            <div key={row} className="flex items-center gap-3 px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <Words
                  className={NAMES[row % NAMES.length]!}
                  text="font-mono text-xs font-medium"
                />
                {/* Words of the usual length, unseen: they wrap where the real ones will. */}
                <span aria-hidden className="text-xs text-transparent select-none">
                  <span className="rounded-full bg-foreground/[0.08] box-decoration-clone">
                    Called by signed-in visitors · live since {formatExactTime(NOON)}
                  </span>
                </span>
              </div>
              <StatusPill tone="neutral">
                <span className="opacity-0">Working</span>
              </StatusPill>
            </div>
          ))}
        </SettingsGroup>
      )}
      <SettingsGroup id="sign-in" title="Sign-in">
        {rows.map((label, row) => (
          <SettingRow key={label} label={label} layout="beside">
            <Words className={WHO[row % WHO.length]!} text="text-[13px]" />
          </SettingRow>
        ))}
      </SettingsGroup>
    </>
  );
}
