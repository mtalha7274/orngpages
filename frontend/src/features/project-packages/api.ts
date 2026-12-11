import {
  type CompleteImportRequest,
  type ExportPackageRequest,
  type ExportPackageResponse,
  PACKAGE_LIMITS,
  PACKAGE_PART_BYTES,
  type PackageJobDto,
  type PackagePreamble,
  PREAMBLE_PROBLEMS,
  readPackagePreamble,
} from '@repo/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';

/** SELF-HOSTED-TO-HOSTED OS6: a project to a file (Settings → Move to another install) and back (Projects → Import). */

export const projectExportsKey = (projectId: string) => ['projects', projectId, 'package'] as const;
export const projectImportsKey = () => ['project-imports'] as const;

const running = (job: PackageJobDto) => ['uploading', 'queued', 'working'].includes(job.status);

export const projectExportsQuery = (projectId: string) =>
  queryOptions({
    queryKey: projectExportsKey(projectId),
    queryFn: ({ signal }) =>
      apiRequest<PackageJobDto[]>(`/projects/${encodeURIComponent(projectId)}/package`, { signal }),
    // While one is being made, check every two seconds.
    refetchInterval: (query) =>
      query.state.data?.some((job) => job.status === 'queued' || job.status === 'working')
        ? 2_000
        : false,
  });

export function startExport(projectId: string, body: ExportPackageRequest) {
  return apiRequest<ExportPackageResponse>(`/projects/${encodeURIComponent(projectId)}/package`, {
    method: 'POST',
    body,
  });
}

/** A one-time link the browser downloads natively (the file can be gigabytes). */
export async function downloadExport(id: string): Promise<void> {
  const { url } = await apiRequest<{ url: string }>(
    `/project-packages/${encodeURIComponent(id)}/link`,
    {
      method: 'POST',
    },
  );
  window.location.assign(url);
}

export function startGoogleReauthFor(next: string) {
  return apiRequest<{ url: string }>('/auth/google/reauth', { method: 'POST', body: { next } });
}

export const projectImportsQuery = () =>
  queryOptions({
    queryKey: projectImportsKey(),
    queryFn: ({ signal }) => apiRequest<PackageJobDto[]>('/project-imports', { signal }),
    refetchInterval: (query) =>
      query.state.data?.some((job) => job.status === 'queued' || job.status === 'working')
        ? 2_000
        : false,
  });

/** The file's label, read in the browser before anything is sent (OS6.26: the plan check comes first). */
export async function readPreamble(
  file: File,
): Promise<{ ok: true; preamble: PackagePreamble } | { ok: false; message: string }> {
  if (file.size > PACKAGE_LIMITS.packageBytes) {
    return {
      ok: false,
      message: 'That file is bigger than one import can take. Contact us to move it.',
    };
  }
  const head = new Uint8Array(await file.slice(0, PACKAGE_LIMITS.preambleBytes + 32).arrayBuffer());
  const read = readPackagePreamble(head);
  return read.ok
    ? { ok: true, preamble: read.preamble }
    : { ok: false, message: PREAMBLE_PROBLEMS[read.reason] };
}

export function startImport(file: File, preamble: PackagePreamble) {
  return apiRequest<PackageJobDto>('/project-imports', {
    method: 'POST',
    body: { preamble, fileName: file.name, bytes: file.size },
  });
}

async function sha256(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Sends the parts the server doesn't have yet (so a dropped connection or a reload picks up where it was), two at a
 * time, each retried three times.
 */
export async function uploadParts(
  job: PackageJobDto,
  file: File,
  onProgress: (sent: number, total: number) => void,
  signal: AbortSignal,
): Promise<PackageJobDto> {
  const total = Math.max(1, Math.ceil(file.size / PACKAGE_PART_BYTES));
  const have = new Set(job.receivedParts);
  const todo = Array.from({ length: total }, (_, index) => index + 1).filter((n) => !have.has(n));
  let sent = total - todo.length;
  onProgress(sent, total);
  let latest = job;
  // Each worker sends its parts one after another on purpose: two parts in flight at a time, never the whole file.
  /* eslint-disable no-await-in-loop */
  const worker = async () => {
    for (let n = todo.shift(); n !== undefined; n = todo.shift()) {
      const part = await file
        .slice((n - 1) * PACKAGE_PART_BYTES, n * PACKAGE_PART_BYTES)
        .arrayBuffer();
      const hash = await sha256(part);
      for (let attempt = 1; ; attempt += 1) {
        try {
          latest = await apiRequest<PackageJobDto>(
            `/project-imports/${encodeURIComponent(job.id)}/parts/${n}`,
            {
              method: 'PUT',
              body: part,
              headers: { 'x-content-sha256': hash },
              timeoutMs: 10 * 60_000,
              signal,
            },
          );
          break;
        } catch (error) {
          if (signal.aborted || attempt >= 3) throw error;
          await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
        }
      }
      sent += 1;
      onProgress(sent, total);
    }
  };
  /* eslint-enable no-await-in-loop */
  await Promise.all([worker(), worker()]);
  return latest;
}

export function completeImport(id: string, body: CompleteImportRequest) {
  return apiRequest<PackageJobDto>(`/project-imports/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    body,
  });
}

export function cancelImport(id: string) {
  return apiRequest<PackageJobDto>(`/project-imports/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export { running as packageJobRunning };
