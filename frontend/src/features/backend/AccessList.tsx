import { type Audience, AUDIENCE_WORDS, type TableAccess } from '@repo/shared/backend';

const ACTIONS = [
  ['read', 'See'],
  ['add', 'Add'],
  ['change', 'Change'],
  ['remove', 'Delete'],
] as const;

/** The same people on one line: "See", then "Add, change, delete". */
export function accessLines(row: TableAccess): { doing: string; who: Audience }[] {
  const byWho = new Map<Audience, string[]>();
  for (const [key, word] of ACTIONS) {
    byWho.set(row[key], [...(byWho.get(row[key]) ?? []), word]);
  }
  return [...byWho].map(([who, words]) => ({
    who,
    doing: words.map((word, index) => (index === 0 ? word : word.toLowerCase())).join(', '),
  }));
}

/** EXTERNAL-BACKEND-PLAN EB4.7: "who can see what", one block per table, in the owner's words. */
export function AccessList({ access }: { access: readonly TableAccess[] }) {
  return (
    <ul className="flex flex-col gap-3.5">
      {access.map((row) => (
        <li key={row.table} className="flex flex-col gap-1">
          <span className="text-[13px] font-medium">{row.table.replaceAll('_', ' ')}</span>
          <dl className="grid grid-cols-[minmax(0,9rem)_1fr] gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            {accessLines(row).map(({ doing, who }) => (
              <div key={who} className="contents">
                <dt>{doing}</dt>
                <dd className="text-foreground/80">{AUDIENCE_WORDS[who]}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}
