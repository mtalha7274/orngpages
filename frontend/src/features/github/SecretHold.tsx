import type { GitHubSecretHoldDto } from '@repo/shared';
import { EaseIn } from './EaseIn';

/** Above this many the sentence says "and N more files", so the list names them all. */
const NAMED_IN_SENTENCE = 2;

/** CODE-EXPORT-PLAN CE1.19: which files a push to a public repo waits for (never what was found in them). */
export function SecretHold({ hold, message }: { hold: GitHubSecretHoldDto; message: string }) {
  return (
    <EaseIn className="space-y-1.5">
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
    </EaseIn>
  );
}
