import { PACKAGE_EXTENSION, type PackageJobDto, type PackagePreamble } from '@repo/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { apiRequest } from '@/lib/api/http';
import {
  cancelImport,
  completeImport,
  projectImportsKey,
  readPreamble,
  startImport,
  uploadParts,
} from './api';
import { Fold, PackageJobRow } from './ProjectPackageSettings';

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

function summary(preamble: PackagePreamble): string {
  const { counts } = preamble;
  const parts = [
    plural(counts.codeFiles, 'file', 'files'),
    plural(counts.assets, 'photo', 'photos'),
    counts.records > 0 && plural(counts.records, 'record', 'records'),
    counts.accounts > 0 && plural(counts.accounts, 'visitor account', 'visitor accounts'),
    counts.leads > 0 && plural(counts.leads, 'lead', 'leads'),
  ].filter(Boolean);
  return parts.join(' · ');
}

const message = (error: unknown) =>
  isApiError(error) ? error.message : 'That didn’t work. Check your connection and try again.';

type Stage = 'pick' | 'upload' | 'passphrase' | 'reading';

/**
 * SELF-HOSTED-TO-HOSTED OS6.5, OS6.14, OS6.26: "Import a project". The file's label is read here first, so a project
 * that doesn't fit the plan is refused before any of it is sent. The upload goes in parts and picks up where it was
 * (choose the same file again after a dropped connection). The worker then reads it into a new project.
 */
export function ImportProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preamble, setPreamble] = useState<PackagePreamble | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>('pick');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<[number, number]>([0, 1]);
  const [passphrase, setPassphrase] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);

  const job = useQuery({
    queryKey: [...projectImportsKey(), jobId],
    queryFn: ({ signal }) =>
      apiRequest<PackageJobDto>(`/project-imports/${encodeURIComponent(jobId!)}`, { signal }),
    enabled: jobId !== null && stage === 'reading',
    refetchInterval: (query) =>
      query.state.data && ['done', 'failed', 'cancelled'].includes(query.state.data.status)
        ? false
        : 2_000,
  });
  const status = job.data?.status;
  useEffect(() => {
    if (status === 'done') {
      void client.invalidateQueries({ queryKey: queryKeys.projectOverview() });
      void client.invalidateQueries({ queryKey: queryKeys.projects(), exact: true });
    }
  }, [status, client]);

  const reset = () => {
    abort.current?.abort();
    setFile(null);
    setPreamble(null);
    setProblem(null);
    setStage('pick');
    setBusy(false);
    setPassphrase('');
    setJobId(null);
    if (input.current) input.current.value = '';
  };

  const choose = async (picked: File | undefined) => {
    setProblem(null);
    if (!picked) return;
    const read = await readPreamble(picked);
    if (!read.ok) {
      setProblem(read.message);
      return;
    }
    setFile(picked);
    setPreamble(read.preamble);
  };

  const finish = async (id: string) => {
    setBusy(true);
    setProblem(null);
    try {
      const done = await completeImport(id, preamble?.encryption ? { passphrase } : {});
      setStage('reading');
      client.setQueryData([...projectImportsKey(), id], done);
    } catch (error) {
      // A wrong passphrase can be tried again without sending the file again.
      setStage('passphrase');
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  };

  const upload = async () => {
    if (!file || !preamble) return;
    setBusy(true);
    setProblem(null);
    abort.current = new AbortController();
    try {
      let current = await startImport(file, preamble);
      setJobId(current.id);
      if (current.status === 'uploading') {
        setStage('upload');
        current = await uploadParts(
          current,
          file,
          (n, total) => setSent([n, total]),
          abort.current.signal,
        );
        await finish(current.id);
      } else {
        // The same file was imported (or is importing) already: show that one.
        setStage('reading');
      }
    } catch (error) {
      if (!abort.current.signal.aborted) {
        setProblem(message(error));
        setStage('pick');
      }
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    abort.current?.abort();
    if (jobId && stage !== 'reading') await cancelImport(jobId).catch(() => undefined);
    reset();
  };

  const close = (next: boolean) => {
    // Closing while the worker reads it is fine: it carries on, and the project appears when it's done.
    if (!next && stage === 'upload') return;
    if (!next) reset();
    onOpenChange(next);
  };

  const current = job.data;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Import a project</DialogTitle>
          <DialogDescription>
            Choose a {PACKAGE_EXTENSION} file made with “Export project”. It arrives as a new,
            unpublished project.
          </DialogDescription>
        </DialogHeader>

        <Fold open={stage === 'pick'}>
          <div className="flex flex-col gap-3">
            <input
              ref={input}
              type="file"
              accept={PACKAGE_EXTENSION}
              className="sr-only"
              id="import-file"
              onChange={(event) => void choose(event.target.files?.[0])}
            />
            <label
              htmlFor="import-file"
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border px-4 py-4 transition-colors duration-200 hover:bg-muted motion-reduce:transition-none"
            >
              <FileUp aria-hidden className="size-5 text-muted-foreground" />
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium">
                  {file ? file.name : 'Choose a file'}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {preamble ? summary(preamble) : 'Nothing is sent until you start.'}
                </span>
              </span>
            </label>
            <Fold open={Boolean(preamble?.encryption)}>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="import-passphrase" className="text-[13px] font-medium">
                  Passphrase
                </label>
                <Input
                  id="import-passphrase"
                  value={passphrase}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="XXXX-XXXX-…"
                  onChange={(event) => setPassphrase(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Shown once when the file was exported, with customers’ data.
                </p>
              </div>
            </Fold>
          </div>
        </Fold>

        <Fold open={stage === 'upload'}>
          <div className="flex flex-col gap-2">
            <Progress value={Math.round((sent[0] / sent[1]) * 100)} aria-label="Upload progress" />
            <p className="text-xs text-muted-foreground">
              Sending the file… keep this page open. If the connection drops, choose the same file
              again: it picks up where it was.
            </p>
          </div>
        </Fold>

        <Fold open={stage === 'passphrase'}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="import-passphrase-again" className="text-[13px] font-medium">
              Passphrase
            </label>
            <Input
              id="import-passphrase-again"
              value={passphrase}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </div>
        </Fold>

        <Fold open={stage === 'reading'}>
          {current ? (
            <ul className="-mx-4">
              <PackageJobRow job={current} />
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">Starting…</p>
          )}
        </Fold>

        {problem && (
          <p className="text-xs text-destructive transition-opacity duration-200 starting:opacity-0">
            {problem}
          </p>
        )}

        <DialogFooter>
          {stage === 'reading' && current?.status === 'done' && current.projectId ? (
            <Link
              to={`/projects/${current.projectId}`}
              className={buttonVariants()}
              onClick={() => close(false)}
            >
              Open project
            </Link>
          ) : stage === 'reading' && current?.status === 'failed' ? (
            <>
              <Button type="button" variant="ghost" onClick={reset}>
                Choose another file
              </Button>
              <Button type="button" disabled={busy} onClick={() => void finish(current.id)}>
                Try again
              </Button>
            </>
          ) : stage === 'reading' ? (
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Close (it carries on)
            </Button>
          ) : stage === 'passphrase' ? (
            <>
              <Button type="button" variant="ghost" onClick={() => void cancel()}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy || !passphrase.trim()}
                onClick={() => jobId && void finish(jobId)}
              >
                {busy && <LoaderCircle aria-hidden className="animate-spin" />}
                Import
              </Button>
            </>
          ) : stage === 'upload' ? (
            <Button type="button" variant="ghost" onClick={() => void cancel()}>
              Cancel
            </Button>
          ) : (
            <Button
              type="button"
              disabled={busy || !preamble || (Boolean(preamble.encryption) && !passphrase.trim())}
              onClick={() => void upload()}
            >
              {busy && <LoaderCircle aria-hidden className="animate-spin" />}
              Import
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
