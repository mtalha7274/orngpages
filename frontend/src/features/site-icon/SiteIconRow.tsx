import type { Project } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { useRef } from 'react';
import { SettingRow } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { uploadImage, validateImageFile } from '@/features/assets/upload';
import { setSiteIcon, siteIconKey, siteIconQuery } from '@/features/projects/settings-api';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';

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
 * uses the logo, else the site's initials. It reaches the live site with the next publish, like other changes.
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
          ? 'Icon saved. Publish to show it on your live site.'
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
      <div className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-[11px] font-semibold text-muted-foreground ring-1 ring-border">
          {icon ? (
            <img src={icon.url} alt="Your browser tab icon" className="size-full object-contain" />
          ) : (
            <span aria-hidden>{initials(project.name)}</span>
          )}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || query.isPending}
          onClick={() => input.current?.click()}
        >
          {upload.isPending && <LoaderCircle aria-hidden className="animate-spin" />}
          {icon ? 'Change' : 'Upload'}
        </Button>
        {icon && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => remove.mutate()}
          >
            Remove
          </Button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Upload a browser tab icon"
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
