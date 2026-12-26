import type { GitHubSecretHoldDto } from '@repo/shared';

/** Above this many the sentence says "and N more files", so the list names them all. */
const NAMED_IN_SENTENCE = 2;

/** CODE-EXPORT-PLAN CE1.19: which files a push to a public repo waits for (never what was found in them). */
export function SecretHold({ hold, message }: { hold: GitHubSecretHoldDto; message: string }) {
  return (
    <div className="grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none starting:grid-rows-[0fr] starting:opacity-0">
      <div className="min-h-0 space-y-1.5 overflow-hidden">
        <p className="text-foreground/85">{message}</p>
        {hold.files.length > NAMED_IN_SENTENCE && (
          <ul
            aria-label="Files that look like they contain a secret key"
            className="space-y-0.5 font-mono text-xs break-all text-muted-foreground"
          >
            {hold.files.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
