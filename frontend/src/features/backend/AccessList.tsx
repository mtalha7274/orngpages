import { AUDIENCE_WORDS, type TableAccess } from '@repo/shared/backend';

const ACTIONS = [
  ['read', 'See it'],
  ['add', 'Add'],
  ['change', 'Change'],
  ['remove', 'Delete'],
] as const;

/** EXTERNAL-BACKEND-PLAN EB4.7: "who can see what", one block per table, in the owner's words. */
export function AccessList({ access }: { access: readonly TableAccess[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {access.map((row) => (
        <li key={row.table} className="flex flex-col gap-1">
          <span className="text-xs font-medium">{row.table.replaceAll('_', ' ')}</span>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            {ACTIONS.map(([key, label]) => (
              <div key={key} className="contents">
                <dt>{label}</dt>
                <dd className="text-foreground/80">{AUDIENCE_WORDS[row[key]]}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}
