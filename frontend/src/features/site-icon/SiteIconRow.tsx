import type { Project } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, LoaderCircle, X } from 'lucide-react';
import { useRef } from 'react';
import { SettingRow } from '@/components/common/SettingsLayout';
import { uploadImage, validateImageFile } from '@/features/assets/upload';
import { setSiteIcon, siteIconKey, siteIconQuery } from '@/features/projects/settings-api';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

/** The site's initials, as a live site without an icon or logo shows them. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (
    words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0]?.slice(0, 2) ?? '?')
  ).toUpperCase();
}

const RETRIES = 5;
const RETRY_MS = 1_500;

/** A large image is processed after the upload: the icon is set once it's ready. */
async function setWhenReady(projectId: string, assetId: string) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- one try at a time, until the image is ready
      return await setSiteIcon(projectId, assetId);
    } catch (error) {
      if (!isApiError(error) || error.code !== 'ICON_NOT_READY' || attempt >= RETRIES) throw error;
      // oxlint-disable-next-line no-await-in-loop -- waits between tries
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

function failed(error: unknown) {
  toast.error(isApiError(error) ? error.message : "That didn't save. Please try again.");
}

/**
 * The browser tab icon (favicon) of the project's live site: an image the owner uploads. Without one, the live site
 * uses the logo, else the site's initials. A live site shows a new one at once (2026-12-13).
 *
 * One tile (you, 2026-12-13): empty, it's the upload; with an icon, clicking it uploads another, and a cross on hover
 * (always shown on touch screens) removes it.
 */
export function SiteIconRow({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const query = useQuery(siteIconQuery(project.id));
  const input = useRef<HTMLInputElement>(null);
  const saved = (data: Awaited<ReturnType<typeof setSiteIcon>>, message: string) => {
    queryClient.setQueryData(siteIconKey(project.id), data);
    toast(message);
  };
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const asset = await uploadImage(project.id, file, 'LOGO');
      return setWhenReady(project.id, asset.id);
    },
    onSuccess: (data) =>
      saved(
        data,
        project.status === 'PUBLISHED'
          ? 'Icon saved. Your live site shows it in a moment.'
          : 'Icon saved',
      ),
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: () => setSiteIcon(project.id, null),
    onSuccess: (data) => saved(data, 'Icon removed'),
    onError: failed,
  });
  const busy = upload.isPending || remove.isPending;
  const icon = query.data?.icon ?? null;
  const fallback = query.data?.usesLogo ? 'your logo' : 'your site’s initials';

  return (
    <SettingRow
      label="Browser tab icon"
      // Beside its label at every width, like Status and Created below it: the controls stay on the right.
      layout="beside"
      description={`Shows in the browser tab and in bookmarks. Without one, it’s ${fallback}.`}
    >
      <div className="group relative">
        <button
          type="button"
          disabled={busy || query.isPending}
          onClick={() => input.current?.click()}
          aria-label={icon ? 'Change the browser tab icon' : 'Upload a browser tab icon'}
          title={icon ? 'Change' : 'Upload'}
          className={cn(
            'flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg text-muted-foreground transition-[background-color,border-color,color,box-shadow] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default motion-reduce:transition-none',
            icon
              ? 'ring-1 ring-border hover:ring-foreground/30'
              : 'border border-dashed border-foreground/25 hover:border-foreground/45 hover:bg-muted hover:text-foreground',
          )}
        >
          {upload.isPending ? (
            <LoaderCircle aria-hidden className="size-4 animate-spin" />
          ) : icon ? (
            <img src={icon.url} alt="Your browser tab icon" className="size-full object-contain" />
          ) : (
            <ImagePlus aria-hidden className="size-4" />
          )}
        </button>
        {icon && !upload.isPending && (
          <button
            type="button"
            disabled={busy}
            onClick={() => remove.mutate()}
            aria-label="Remove the browser tab icon"
            title="Remove"
            className="absolute -top-1.5 -right-1.5 flex size-5 scale-90 items-center justify-center rounded-full bg-foreground text-background opacity-0 shadow-sm transition-[opacity,transform] duration-200 outline-none group-focus-within:scale-100 group-focus-within:opacity-100 group-hover:scale-100 group-hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none pointer-coarse:scale-100 pointer-coarse:opacity-100"
          >
            {remove.isPending ? (
              <LoaderCircle aria-hidden className="size-3 animate-spin" />
            ) : (
              <X aria-hidden className="size-3" />
            )}
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-hidden
          tabIndex={-1}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            const problem = validateImageFile(file, 'LOGO');
            if (problem) toast.error(problem);
            else upload.mutate(file);
          }}
        />
      </div>
    </SettingRow>
  );
}
