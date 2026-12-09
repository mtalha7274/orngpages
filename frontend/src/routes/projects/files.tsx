import type { AppFile } from '@repo/shared/app';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Loader2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatExactTime, formatRelativeTime } from '@/features/agent/format-time';
import type { DataEnv } from '@/features/app/api';
import { DataEnvSwitch } from '@/features/app/DataEnvSwitch';
import {
  deleteFile,
  downloadFile,
  filePreviewQuery,
  filesKey,
  filesQuery,
  formatBytes,
} from '@/features/app/files-api';
import { usageKey } from '@/features/app/usage-api';
import { UsageMeter } from '@/features/app/UsageMeter';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { CapabilityOff } from '@/features/capabilities/CapabilityOff';
import { useProject } from '@/features/projects/use-project';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

/** CAPABILITIES-PLAN CB10: Cloud → Files, the photos and documents visitors uploaded (preview or live). */
export function Component() {
  const project = useProject();
  if (!(project.capabilities ?? []).includes('files')) {
    return <CapabilityOff capability="files" />;
  }
  return <FilesView />;
}

function FilesView() {
  const project = useProject();
  const [env, setEnv] = useState<DataEnv>(project.status === 'PUBLISHED' ? 'live' : 'preview');
  const files = useQuery(filesQuery(project.id, env));
  const [openId, setOpenId] = useState<string | null>(null);
  const open = files.data?.find((file) => file.id === openId) ?? null;

  return (
    <div className="@container flex min-w-0 flex-col">
      <h1 className="sr-only">Files</h1>
      <div className="flex items-center gap-2 border-b border-separator px-4 py-2">
        <p className="text-[13px] font-medium">
          Files{' '}
          {files.data && (
            <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
              {files.data.length}
            </span>
          )}
        </p>
        <UsageMeter kind="storage" env={env} className="ml-auto" />
        <DataEnvSwitch
          env={env}
          className="ml-0"
          onChange={(next) => {
            setEnv(next);
            setOpenId(null);
          }}
        />
      </div>
      {files.isPending ? (
        <FullPageSpinner />
      ) : files.isError ? (
        <InlineError message="Files didn't load." onRetry={() => void files.refetch()} />
      ) : files.data.length === 0 ? (
        <PanelEmpty
          capability="files"
          title="No files yet"
          description={
            env === 'preview'
              ? 'Upload a file in your app in the preview to see it here.'
              : 'Files people upload on your published app show up here.'
          }
        />
      ) : (
        <ul
          aria-label="Files"
          className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5"
        >
          {files.data.map((file) => (
            <li key={file.id} className="min-w-0">
              <FileTile file={file} env={env} onOpen={() => setOpenId(file.id)} />
            </li>
          ))}
        </ul>
      )}
      <FileDialog file={open} env={env} onClose={() => setOpenId(null)} />
    </div>
  );
}

function extension(file: AppFile): string {
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1];
  return (fromName ?? file.type.split('/')[1] ?? 'file').toUpperCase();
}

function Thumbnail({ file, env, large }: { file: AppFile; env: DataEnv; large?: boolean }) {
  const project = useProject();
  const preview = useQuery(filePreviewQuery(project.id, env, file));
  if (file.type.startsWith('image/') && preview.data) {
    return (
      <img
        src={preview.data}
        alt={file.name}
        className={cn(
          'size-full animate-page',
          large ? 'max-h-[55vh] object-contain' : 'object-cover',
        )}
      />
    );
  }
  if (file.type.startsWith('image/') && preview.isPending) {
    return <span aria-hidden className="size-full animate-pulse bg-foreground/[0.04]" />;
  }
  return (
    <span className="flex flex-col items-center gap-1.5 text-muted-foreground">
      <FileText aria-hidden className={large ? 'size-10' : 'size-7'} />
      <span className="text-[10px] font-medium tracking-wide">{extension(file)}</span>
    </span>
  );
}

/** A file in the grid: its picture, name and when it came; who sent it and the rest are a click away. */
function FileTile({ file, env, onOpen }: { file: AppFile; env: DataEnv; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full cursor-pointer flex-col gap-2 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      <span className="grid aspect-square w-full place-items-center overflow-hidden rounded-xl border border-separator bg-mist/60 transition-[border-color,box-shadow] duration-200 group-hover:border-foreground/15 group-hover:shadow-soft">
        <Thumbnail file={file} env={env} />
      </span>
      <span className="min-w-0 px-0.5">
        <span className="block truncate text-[13px] font-medium">{file.name}</span>
        <span
          className="block truncate text-xs text-muted-foreground"
          title={formatExactTime(file.createdAt)}
        >
          {formatRelativeTime(file.createdAt)}
        </span>
      </span>
    </button>
  );
}

function FileDialog({
  file,
  env,
  onClose,
}: {
  file: AppFile | null;
  env: DataEnv;
  onClose: () => void;
}) {
  const project = useProject();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const remove = useMutation({
    mutationFn: (target: AppFile) => deleteFile(project.id, env, target.id),
    onSuccess: (_result, target) => {
      queryClient.setQueryData<AppFile[]>(filesKey(project.id, env), (list) =>
        list?.filter((item) => item.id !== target.id),
      );
      void queryClient.invalidateQueries({ queryKey: usageKey(project.id, env) });
      toast('File deleted');
      close();
    },
    onError: () => toast.error("The file wasn't deleted. Try again."),
  });
  function close() {
    setConfirming(false);
    onClose();
  }
  async function download(target: AppFile) {
    setDownloading(true);
    try {
      await downloadFile(project.id, env, target);
    } catch {
      toast.error("The file didn't download. Try again.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Dialog open={file !== null} onOpenChange={(next) => !next && close()}>
      {file && (
        <DialogContent className="gap-4 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="truncate pr-6">{file.name}</DialogTitle>
            <DialogDescription>
              {[formatBytes(file.size), formatExactTime(file.createdAt)]
                .filter(Boolean)
                .join(' · ')}
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-h-40 place-items-center overflow-hidden rounded-xl border border-separator bg-mist/60">
            <Thumbnail file={file} env={env} large />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
            <dt className="text-muted-foreground">Uploaded by</dt>
            <dd className="truncate">{file.uploadedBy ?? 'An account that no longer exists'}</dd>
            {file.collection && (
              <>
                <dt className="text-muted-foreground">Attached to</dt>
                <dd className="truncate">
                  A record in <span className="font-medium">{file.collection}</span>
                </dd>
              </>
            )}
          </dl>
          <DialogFooter className="items-center sm:justify-between">
            {confirming ? (
              <p className="text-[13px] text-muted-foreground">
                Delete it? Pages that show it will show a gap.
              </p>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
                <Trash2 aria-hidden />
                Delete
              </Button>
            )}
            <div className="flex gap-2">
              {confirming ? (
                <>
                  <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
                    Keep it
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(file)}
                  >
                    {remove.isPending && <Loader2 aria-hidden className="animate-spin" />}
                    Delete file
                  </Button>
                </>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={downloading}
                  onClick={() => void download(file)}
                >
                  {downloading ? (
                    <Loader2 aria-hidden className="animate-spin" />
                  ) : (
                    <Download aria-hidden />
                  )}
                  Download
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
