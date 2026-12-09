import {
  type AdminSiteTemplate,
  type AdminTemplatePackage,
  type AdminUploadTemplateRequest,
  type SiteTemplatePreview,
  TEMPLATE_MAX_BYTES,
  TEMPLATE_META_FILE,
} from '@repo/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { strToU8, unzipSync, zipSync } from 'fflate';
import {
  Check,
  Copy,
  Download,
  Monitor,
  Pencil,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { type ReactNode, type SyntheticEvent, useEffect, useRef, useState } from 'react';
import { type ActionConfig, ActionDialog } from '@/components/action-dialog';
import { MoreOptions } from '@/components/more-options';
import {
  Badge,
  Button,
  Card,
  cx,
  DataTable,
  ErrorBox,
  PageHeader,
  Pagination,
  Spinner,
} from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useClientPages } from '@/lib/client-pages';
import { dateTime } from '@/lib/format';

/** Text files a template can hold; anything else is sent empty so the API names it as not allowed. */
const TEXT_FILE_RE = /\.(?:json|tsx|ts|css|md)$/;
/** When to look again for the thumbnails the worker takes after uploads (one at a time, a few seconds each). */
const THUMBNAIL_REFRESH_MS = [6_000, 20_000, 60_000, 150_000];
/** A template that unpacks to more than this is refused before anything is read (the API's limit is lower). */
const MAX_UNZIPPED_BYTES = TEMPLATE_MAX_BYTES * 3;
/** A zip of several templates may unpack to this much. */
const MAX_BUNDLE_BYTES = 100_000_000;
/** Uploads checked at the same time: each is built on the API, so a few at once, not all. */
const UPLOADS_AT_ONCE = 3;

type UploadState =
  | { status: 'waiting' }
  | { status: 'uploading' }
  | { status: 'done'; template: AdminSiteTemplate; replaced: boolean }
  | { status: 'exists'; message: string }
  | { status: 'failed'; message: string; issues: string[] };

interface UploadRow {
  id: string;
  fileName: string;
  /** The template's files, or nothing when the zip couldn't be read (the row is failed then). */
  files: Record<string, string> | null;
  state: UploadState;
}

interface PickedTemplate {
  name: string;
  files: Record<string, string>;
}

function isJunk(path: string): boolean {
  return (
    path.endsWith('/') ||
    path.split('/').some((part) => part === '__MACOSX' || part === '.DS_Store')
  );
}

function unzipChecked(
  bytes: Uint8Array,
  limit: number,
  tooBig: string,
): Record<string, Uint8Array> {
  let total = 0;
  return unzipSync(bytes, {
    filter: (entry) => {
      total += entry.originalSize;
      if (total > limit) {
        throw new Error(tooBig);
      }
      return !isJunk(entry.name);
    },
  });
}

/** One template's files as text. Folders around them are left to the API (`normalizeTemplatePackage`). */
function asText(entries: [string, Uint8Array][]): Record<string, string> {
  const decoder = new TextDecoder();
  return Object.fromEntries(
    entries.map(([path, bytes]) => [path, TEXT_FILE_RE.test(path) ? decoder.decode(bytes) : '']),
  );
}

/**
 * The templates in one zip: a single template, a zip of template zips, or a zip with one folder per template
 * (each folder has its own `template.json`).
 */
async function readZip(file: File): Promise<PickedTemplate[]> {
  const entries = Object.entries(
    unzipChecked(
      new Uint8Array(await file.arrayBuffer()),
      MAX_BUNDLE_BYTES,
      'This zip unpacks to more than an upload can hold.',
    ),
  );
  const zips = entries.filter(([path]) => path.toLowerCase().endsWith('.zip'));
  if (zips.length > 0) {
    return zips.map(([path, bytes]) => ({
      name: path.split('/').pop() ?? path,
      files: asText(
        Object.entries(
          unzipChecked(
            bytes,
            MAX_UNZIPPED_BYTES,
            'This zip unpacks to more than a template can hold.',
          ),
        ),
      ),
    }));
  }
  // Each folder holding a template.json is a template; a file belongs to the deepest one it's in.
  const roots = entries
    .map(([path]) => path)
    .filter((path) => path === TEMPLATE_META_FILE || path.endsWith(`/${TEMPLATE_META_FILE}`))
    .map((path) => path.slice(0, -TEMPLATE_META_FILE.length))
    .toSorted((a, b) => b.length - a.length);
  if (roots.length <= 1) {
    const size = entries.reduce((sum, [, bytes]) => sum + bytes.length, 0);
    if (size > MAX_UNZIPPED_BYTES) {
      throw new Error('This zip unpacks to more than a template can hold.');
    }
    return [{ name: file.name, files: asText(entries) }];
  }
  const byRoot = new Map<string, [string, Uint8Array][]>(roots.map((root) => [root, []]));
  for (const [path, bytes] of entries) {
    const root = roots.find((candidate) => path.startsWith(candidate));
    if (root !== undefined) {
      byRoot.get(root)!.push([path.slice(root.length), bytes]);
    }
  }
  return [...byRoot]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([root, files]) => ({
      name: `${file.name}: ${root.slice(0, -1) || 'top level'}`,
      files: asText(files),
    }));
}

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * docs/TEMPLATES-PLAN.md: the template library owners start sites from. Templates are uploaded here as zips (built
 * by any AI from the "AI prompt" format), checked like a site edit, and stored in the database. The price and
 * whether owners see a template are set here too.
 */
export function TemplatesPage() {
  const templates = useQuery({
    queryKey: ['templates'],
    queryFn: () => api<{ items: AdminSiteTemplate[] }>('/templates'),
  });
  const [action, setAction] = useState<ActionConfig | null>(null);
  const [uploading, setUploading] = useState(false);
  const [prompting, setPrompting] = useState(false);
  const [previewing, setPreviewing] = useState<AdminSiteTemplate | null>(null);
  // Twenty at a time: the API sends the whole library.
  const paging = useClientPages(templates.data?.items ?? [], 20);

  const edit = (row: AdminSiteTemplate) =>
    setAction({
      title: `Edit ${row.name}`,
      description: 'Owners see the new price at once. Hidden templates disappear from the gallery.',
      confirmLabel: 'Save',
      fields: [
        {
          name: 'priceCredits',
          label: 'Price (credits)',
          type: 'number',
          step: '0.01',
          defaultValue: String(row.priceCredits),
          required: true,
        },
        {
          name: 'published',
          label: 'Shown to owners',
          type: 'select',
          options: [
            { value: 'yes', label: 'Yes, in the gallery' },
            { value: 'no', label: 'No, hidden' },
          ],
          defaultValue: row.published ? 'yes' : 'no',
        },
      ],
      submit: (values, reason) =>
        api<AdminSiteTemplate>(`/templates/${row.id}`, {
          method: 'PATCH',
          body: {
            priceCredits: Number(values.priceCredits),
            published: values.published === 'yes',
            reason,
          },
        }),
    });

  const remove = (row: AdminSiteTemplate) =>
    setAction({
      title: `Delete ${row.name}`,
      description: `It leaves the gallery and the library. The ${row.useCount} site${row.useCount === 1 ? '' : 's'} started from it keep their own copy. Download it first if you may want it back.`,
      confirmLabel: 'Delete template',
      danger: true,
      submit: (_values, reason) =>
        api(`/templates/${row.id}`, { method: 'DELETE', body: { reason } }),
    });

  const download = async (row: AdminSiteTemplate) => {
    const pkg = await api<AdminTemplatePackage>(`/templates/${row.id}/files`);
    const zip = zipSync(
      Object.fromEntries(Object.entries(pkg.files).map(([path, text]) => [path, strToU8(text)])),
    );
    saveBlob(new Blob([zip.slice()], { type: 'application/zip' }), `${pkg.slug}.zip`);
  };

  return (
    <>
      <PageHeader
        title="Templates"
        subtitle="Finished sites owners can start from instead of an AI build."
        actions={
          <Button variant="primary" onClick={() => setUploading(true)}>
            <Upload className="size-4" aria-hidden /> Upload templates
          </Button>
        }
      />
      {/* How a template is made, and the prompt for it, a click away. */}
      <MoreOptions label="How to make a template" className="mb-4">
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <span>
            Write your idea, paste the AI prompt below it, and upload the zip the AI gives you.
          </span>
          <Button size="sm" onClick={() => setPrompting(true)}>
            <Sparkles className="size-3.5" aria-hidden /> AI prompt
          </Button>
        </div>
      </MoreOptions>
      {templates.isPending ? (
        <Spinner />
      ) : templates.isError ? (
        <ErrorBox error={templates.error} />
      ) : (
        <Card padded={false}>
          <DataTable<AdminSiteTemplate>
            rows={paging.items}
            rowKey={(row) => row.id}
            empty="No templates yet. Upload one."
            columns={[
              {
                key: 'thumb',
                header: '',
                render: (row) => (
                  <button
                    type="button"
                    onClick={() => setPreviewing(row)}
                    aria-label={`Preview ${row.name}`}
                    title="Preview"
                    className="border-line block h-12 w-20 overflow-hidden rounded border transition-shadow hover:ring-4 hover:ring-slate/30"
                  >
                    {row.thumbnailUrl ? (
                      <img
                        src={row.thumbnailUrl}
                        alt=""
                        className="h-full w-full object-cover object-top"
                      />
                    ) : (
                      <span className="text-xs text-muted">Preview</span>
                    )}
                  </button>
                ),
              },
              {
                key: 'name',
                header: 'Template',
                render: (row) => (
                  <div>
                    <div className="font-medium">{row.name}</div>
                    <div className="text-xs text-muted">
                      {row.category} · {row.slug} · {row.pages.length} page
                      {row.pages.length === 1 ? '' : 's'}
                    </div>
                  </div>
                ),
              },
              {
                key: 'price',
                header: 'Price',
                align: 'right',
                render: (row) => (
                  <span className="whitespace-nowrap">{row.priceCredits} credits</span>
                ),
              },
              {
                key: 'published',
                header: 'Gallery',
                render: (row) =>
                  row.published ? <Badge tone="ok">shown</Badge> : <Badge>hidden</Badge>,
              },
              {
                key: 'uses',
                header: 'Sites started',
                align: 'right',
                render: (row) => row.useCount,
              },
              { key: 'updated', header: 'Updated', render: (row) => dateTime(row.updatedAt) },
              {
                key: 'actions',
                header: '',
                render: (row) => (
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" onClick={() => edit(row)}>
                      <Pencil className="size-3.5" aria-hidden /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Download ${row.name}`}
                      title="Download as zip"
                      onClick={() => void download(row)}
                    >
                      <Download className="size-3.5" aria-hidden />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete ${row.name}`}
                      title="Delete"
                      onClick={() => remove(row)}
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                ),
              },
            ]}
          />
          {paging.paged && (
            <Pagination
              page={paging.page}
              pageSize={paging.pageSize}
              total={paging.total}
              onPage={paging.onPage}
            />
          )}
        </Card>
      )}
      <ActionDialog config={action} onClose={() => setAction(null)} />
      <UploadDialog open={uploading} onClose={() => setUploading(false)} />
      <PromptDialog open={prompting} onClose={() => setPrompting(false)} />
      <PreviewDialog template={previewing} onClose={() => setPreviewing(null)} />
    </>
  );
}

const MODAL_SIZES = {
  md: 'w-[min(36rem,calc(100vw-2rem))]',
  lg: 'w-[min(48rem,calc(100vw-2rem))]',
  full: 'h-[92dvh] w-[min(96vw,80rem)] max-w-none',
};

function Modal({
  open,
  onClose,
  title,
  description,
  children,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: ReactNode;
  children: ReactNode;
  size?: 'md' | 'lg' | 'full';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog?.open) {
      dialog.close();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={`border-line/70 bg-panel m-auto rounded-[1.75rem] border p-0 text-ink shadow-elevated ${MODAL_SIZES[size]}`}
    >
      {open && (
        <div className={`flex flex-col gap-4 ${size === 'full' ? 'h-full p-4' : 'p-6'}`}>
          <div>
            <h2 className="text-xl font-bold">{title}</h2>
            <div className="mt-1 text-sm text-muted">{description}</div>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

function PromptDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prompt = useQuery({
    queryKey: ['templates', 'authoring-prompt'],
    queryFn: () => api<{ prompt: string }>('/templates/authoring-prompt'),
    enabled: open,
  });
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(prompt.data!.prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2_000);
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="AI prompt for a new template"
      description="In an AI that can make files (Claude, ChatGPT…), first write your idea: the kind of business and the design you want. Then paste this prompt below it and send both together. The prompt only describes the format. Upload the zip it gives you."
    >
      {prompt.isPending ? (
        <Spinner />
      ) : prompt.isError ? (
        <ErrorBox error={prompt.error} />
      ) : (
        <pre className="border-line/70 max-h-[55vh] overflow-auto rounded-xl border bg-mist p-4 text-xs whitespace-pre-wrap">
          {prompt.data.prompt}
        </pre>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" disabled={!prompt.data} onClick={() => void copy()}>
          {copied ? (
            <Check className="size-4" aria-hidden />
          ) : (
            <Copy className="size-4" aria-hidden />
          )}
          {copied ? 'Copied' : 'Copy prompt'}
        </Button>
      </div>
    </Modal>
  );
}

/** Resolves preview links against a made-up origin: anything not on it (tel:, mailto:, other sites) goes nowhere. */
const PREVIEW_ORIGIN = 'https://preview.invalid';

/**
 * The template as owners preview it (hidden ones too), in a frame that runs no scripts. Its own menu moves between
 * pages: this dialog handles the frame's link clicks, as the owners' gallery does.
 */
function PreviewDialog({
  template,
  onClose,
}: {
  template: AdminSiteTemplate | null;
  onClose: () => void;
}) {
  const preview = useQuery({
    queryKey: ['templates', template?.id, 'preview', template?.updatedAt],
    queryFn: () => api<SiteTemplatePreview>(`/templates/${template!.id}/preview`),
    enabled: Boolean(template),
  });
  const [path, setPath] = useState('/');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const pendingHash = useRef<string | null>(null);
  const pages = preview.data?.pages ?? [];
  const page = pages.find((item) => item.path === path) ?? pages[0];

  const close = () => {
    setPath('/');
    onClose();
  };

  const onFrameLoad = (event: SyntheticEvent<HTMLIFrameElement>) => {
    const doc = event.currentTarget.contentDocument;
    if (!doc || !page) {
      return;
    }
    const scrollTo = (id: string | null, smooth: boolean) => {
      const target = id ? doc.getElementById(id) : null;
      if (target) {
        target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
      } else {
        doc.scrollingElement?.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
      }
    };
    if (pendingHash.current) {
      scrollTo(pendingHash.current, false);
      pendingHash.current = null;
    }
    doc.addEventListener('click', (click) => {
      // The frame's own Element class differs from this window's, so no `instanceof`.
      const link = (click.target as Element | null)?.closest?.('a[href]');
      if (!link) {
        return;
      }
      click.preventDefault();
      link.closest('details')?.removeAttribute('open');
      const url = new URL(link.getAttribute('href') ?? '', `${PREVIEW_ORIGIN}${page.path}`);
      if (url.origin !== PREVIEW_ORIGIN) {
        return;
      }
      const hash = decodeURIComponent(url.hash.slice(1)) || null;
      const target = pages.find((item) => item.path === url.pathname);
      if (!target || target.path === page.path) {
        scrollTo(hash, true);
        return;
      }
      pendingHash.current = hash;
      setPath(target.path);
    });
  };

  return (
    <Modal
      open={Boolean(template)}
      onClose={close}
      size="full"
      title={template?.name ?? ''}
      description={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 flex-1 basis-80">
            {template?.category} · {template?.description}
          </span>
          {template &&
            (template.published ? <Badge tone="ok">shown</Badge> : <Badge>hidden</Badge>)}
          <span className="whitespace-nowrap">{template?.priceCredits} credits</span>
          <span className="border-line flex rounded-full border p-0.5">
            {(
              [
                ['desktop', Monitor, 'Desktop'],
                ['mobile', Smartphone, 'Phone'],
              ] as const
            ).map(([value, Icon, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={device === value}
                aria-label={label}
                onClick={() => setDevice(value)}
                className={cx(
                  'rounded-full px-2.5 py-1',
                  device === value ? 'bg-slate text-paper' : 'text-muted',
                )}
              >
                <Icon aria-hidden className="size-4" />
              </button>
            ))}
          </span>
          <Button size="sm" variant="ghost" onClick={close} aria-label="Close preview">
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      }
    >
      <div className="border-line/70 flex min-h-0 flex-1 justify-center overflow-hidden rounded-xl border bg-mist">
        {preview.isError ? (
          <div className="self-center">
            <ErrorBox error={preview.error} />
          </div>
        ) : page ? (
          <iframe
            key={`${template?.id}${page.path}`}
            title={`${template?.name} preview: ${page.label}`}
            srcDoc={page.html}
            // Static HTML only: no scripts, no forms. Same origin (still no scripts inside) so `onFrameLoad` can
            // handle its links.
            sandbox="allow-same-origin"
            onLoad={onFrameLoad}
            className={cx(
              'h-full bg-white transition-[width] duration-300',
              device === 'mobile' ? 'border-line w-[390px] border-x' : 'w-full',
            )}
          />
        ) : (
          <div className="self-center">
            <Spinner label="Building the preview…" />
          </div>
        )}
      </div>
    </Modal>
  );
}

function UploadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [published, setPublished] = useState(true);
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [dragging, setDragging] = useState(false);

  const setState = (id: string, state: UploadState) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, state } : row)));

  const send = async (row: UploadRow, replace: boolean) => {
    setState(row.id, { status: 'uploading' });
    try {
      const body: AdminUploadTemplateRequest = { files: row.files!, replace, published };
      const template = await api<AdminSiteTemplate>('/templates', { method: 'POST', body });
      setState(row.id, { status: 'done', template, replaced: replace });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'TEMPLATE_EXISTS') {
        setState(row.id, { status: 'exists', message: error.message });
        return;
      }
      const issues =
        error instanceof ApiError
          ? ((error.details as { issues?: string[] } | null)?.issues ?? [])
          : [];
      setState(row.id, {
        status: 'failed',
        message: error instanceof Error ? error.message : 'The upload failed.',
        issues,
      });
    }
  };

  /** Uploads a few at a time, then refreshes the list (and again as the worker adds thumbnails). */
  const sendAll = async (batch: UploadRow[], replace: boolean) => {
    for (const row of batch) {
      setState(row.id, { status: 'waiting' });
    }
    const queue = [...batch];
    await Promise.all(
      Array.from({ length: Math.min(UPLOADS_AT_ONCE, queue.length) }, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          // eslint-disable-next-line no-await-in-loop -- each worker sends one at a time
          await send(row, replace);
        }
      }),
    );
    await queryClient.invalidateQueries({ queryKey: ['templates'] });
    for (const delay of THUMBNAIL_REFRESH_MS) {
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['templates'] }), delay);
    }
  };

  const pick = async (list: FileList | null) => {
    // Copied first: the input is cleared right after this starts, which empties its live FileList.
    const files = [...(list ?? [])];
    const picked: UploadRow[] = [];
    for (const file of files) {
      try {
        if (!file.name.toLowerCase().endsWith('.zip')) {
          throw new Error('Not a zip file.');
        }
        // eslint-disable-next-line no-await-in-loop -- reading is local and quick
        for (const template of await readZip(file)) {
          picked.push({
            id: crypto.randomUUID(),
            fileName: template.name,
            files: template.files,
            state: { status: 'waiting' },
          });
        }
      } catch (error) {
        picked.push({
          id: crypto.randomUUID(),
          fileName: file.name,
          files: null,
          state: {
            status: 'failed',
            message:
              error instanceof Error ? error.message : "This file couldn't be read as a zip.",
            issues: [],
          },
        });
      }
    }
    setRows((current) => [...picked, ...current]);
    await sendAll(
      picked.filter((row) => row.files),
      false,
    );
  };

  const close = () => {
    setRows([]);
    onClose();
  };
  const count = (status: UploadState['status']) =>
    rows.filter((row) => row.state.status === status).length;
  const existing = rows.filter((row) => row.state.status === 'exists');
  const pending = count('waiting') + count('uploading');
  const added = rows.filter((row) => row.state.status === 'done' && !row.state.replaced).length;
  const replaced = count('done') - added;
  const summary = [
    pending > 0 && `${pending} to check`,
    added > 0 && `${added} added`,
    replaced > 0 && `${replaced} replaced`,
    existing.length > 0 && `${existing.length} already exist`,
    count('failed') > 0 && `${count('failed')} need fixing`,
  ].filter(Boolean);

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title="Upload templates"
      description="Pick one zip or many at once. A zip can also hold several templates: template zips, or one folder per template. Each is built and checked like any site edit; if anything needs fixing, you'll see what. Uploading a slug that exists offers to replace its design (its price and visibility stay)."
    >
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={published}
          onChange={(event) => setPublished(event.target.checked)}
        />
        Show new templates in the gallery right away
      </label>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        multiple
        className="hidden"
        onChange={(event) => {
          void pick(event.target.files);
          event.target.value = '';
        }}
      />
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void pick(event.dataTransfer.files);
        }}
        className={cx(
          'flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center text-sm transition-colors',
          dragging ? 'border-slate bg-mist' : 'border-line',
        )}
      >
        <Button variant="primary" onClick={() => input.current?.click()}>
          <Upload className="size-4" aria-hidden /> Choose zip files
        </Button>
        <p className="text-muted">or drop them here. Select as many as you like.</p>
      </div>
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-muted">
            {rows.length} template{rows.length === 1 ? '' : 's'}: {summary.join(', ')}
          </span>
          {existing.length > 1 && (
            <Button size="sm" onClick={() => void sendAll(existing, true)}>
              Replace all {existing.length}
            </Button>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <ul className="border-line/70 flex max-h-[45vh] flex-col divide-y overflow-auto rounded-xl border">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-col gap-1.5 px-4 py-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate font-medium">{row.fileName}</span>
                <UploadStatus state={row.state} />
              </div>
              {row.state.status === 'done' && (
                <p className="text-muted">
                  {row.state.template.name} ({row.state.template.category}),{' '}
                  {row.state.replaced
                    ? 'design replaced'
                    : row.state.template.published
                      ? 'in the gallery now'
                      : 'hidden until you show it'}
                  .
                </p>
              )}
              {row.state.status === 'exists' && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-muted">{row.state.message}</p>
                  <Button size="sm" onClick={() => void sendAll([row], true)}>
                    Replace its design
                  </Button>
                </div>
              )}
              {row.state.status === 'failed' && (
                <div className="text-danger">
                  <p>{row.state.message}</p>
                  {row.state.issues.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-xs">
                      {row.state.issues.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button onClick={close}>Done</Button>
      </div>
    </Modal>
  );
}

function UploadStatus({ state }: { state: UploadState }) {
  if (state.status === 'waiting') {
    return <Badge>waiting</Badge>;
  }
  if (state.status === 'uploading') {
    return <Badge tone="info">checking…</Badge>;
  }
  if (state.status === 'done') {
    return <Badge tone="ok">{state.replaced ? 'replaced' : 'added'}</Badge>;
  }
  return state.status === 'exists' ? (
    <Badge tone="warn">already exists</Badge>
  ) : (
    <Badge tone="danger">needs fixing</Badge>
  );
}
