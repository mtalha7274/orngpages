import type { CodeExportInfoDto } from '@repo/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATA_EXPORT_ANCHOR } from '@/features/data-export/api';
import { apiUrl, buildProject, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { DownloadButton } from './DownloadButton';

/** CODE-EXPORT-PLAN CE8.5: the Download dialog's states. */

const project = buildProject();
const INFO: CodeExportInfoDto = {
  versionId: 'v1',
  slug: 'blue-lagoon',
  fileCount: 42,
  imageCount: 3,
  totalBytes: 2.5 * 1024 * 1024,
  imagesBundled: true,
  outsidePages: ['/account'],
  formEndpoint: `https://app.example.com/api/v1/forms/${project.id}`,
};

function mockInfo(response: () => Response | Promise<Response>) {
  server.use(http.get(apiUrl(`/projects/${project.id}/code/export`), response));
}

async function openDialog() {
  renderWithProviders(<DownloadButton project={project} />, { session: testSession });
  await userEvent.click(screen.getByRole('button', { name: 'Download' }));
  return screen.findByRole('dialog', { name: 'Download your code' });
}

describe('DownloadButton', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows a placeholder and keeps Download off while the summary loads', async () => {
    mockInfo(async () => {
      await delay('infinite');
      return HttpResponse.json(INFO);
    });
    const dialog = await openDialog();
    expect(within(dialog).getByLabelText('Preparing the download')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Download .zip' })).toBeDisabled();
  });

  it('summarises the project, its photos and the pages left out', async () => {
    mockInfo(() => HttpResponse.json(INFO));
    const dialog = await openDialog();
    expect(
      await within(dialog).findByText(/A React and TypeScript project built with Vite: 42 files/),
    ).toHaveTextContent('2.5 MB');
    expect(dialog).toHaveTextContent('3 photos included, so they stay with the site.');
    expect(within(dialog).getByText('/account')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      `/projects/${project.id}/settings#${DATA_EXPORT_ANCHOR}`,
    );
    expect(within(dialog).getByRole('button', { name: 'Download .zip' })).toBeEnabled();
  });

  it('says photos stay as links when they are over the limit', async () => {
    mockInfo(() => HttpResponse.json({ ...INFO, imagesBundled: false, outsidePages: [] }));
    const dialog = await openDialog();
    expect(await within(dialog).findByText(/Your photos are over 200 MB/)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("aren't in the download yet");
  });

  it('explains a project that has no build yet', async () => {
    mockInfo(() =>
      HttpResponse.json(
        { error: { code: 'NOT_READY', message: 'Not built yet.' } },
        { status: 409 },
      ),
    );
    const dialog = await openDialog();
    expect(
      await within(dialog).findByText('You can download the code after the first build.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Download .zip' })).toBeDisabled();
  });

  it("shows the server's message when the summary fails", async () => {
    mockInfo(() =>
      HttpResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Downloads are paused for this project.' } },
        { status: 403 },
      ),
    );
    const dialog = await openDialog();
    expect(
      await within(dialog).findByText('Downloads are paused for this project.'),
    ).toBeInTheDocument();
  });

  it('downloads through a one-time link and closes', async () => {
    mockInfo(() => HttpResponse.json(INFO));
    server.use(
      http.post(apiUrl(`/projects/${project.id}/code/export/link`), () =>
        HttpResponse.json({
          url: 'https://api.example.com/api/v1/code-export/token',
          expiresAt: new Date().toISOString(),
        }),
      ),
    );
    const dialog = await openDialog();
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal('location', {
      href: window.location.href,
      origin: window.location.origin,
      assign,
    });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Download .zip' }));
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://api.example.com/api/v1/code-export/token'),
    );
    expect(await screen.findByText('Your download is starting')).toBeInTheDocument();
  });
});
