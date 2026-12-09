import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { buildProject } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderWithProviders } from '@/test/render';
import { initials, SiteIconRow } from './SiteIconRow';

vi.mock('@/features/assets/upload', () => ({
  uploadImage: vi.fn<() => Promise<{ id: string; status: string }>>(async () => ({
    id: 'asset-1',
    status: 'READY',
  })),
  validateImageFile: () => null,
}));

const ICON = { assetId: 'asset-1', url: 'https://assets.example.com/icon.png' };

describe('the browser tab icon in settings', () => {
  it('shows the initials, uploads an icon, then removes it', async () => {
    let current: typeof ICON | null = null;
    const sent: unknown[] = [];
    server.use(
      http.get('*/api/v1/projects/:projectId/site-icon', () =>
        HttpResponse.json({ icon: current, usesLogo: false }),
      ),
      http.put('*/api/v1/projects/:projectId/site-icon', async ({ request }) => {
        const body = (await request.json()) as { assetId: string | null };
        sent.push(body);
        current = body.assetId ? ICON : null;
        return HttpResponse.json({ icon: current, usesLogo: false });
      }),
    );
    renderWithProviders(<SiteIconRow project={buildProject({ name: 'Pool Pros' })} />);
    // Nothing of its own yet: the site's initials, and Upload.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled());
    expect(screen.getByText('PP')).toBeInTheDocument();
    // Beside its label at every width, like Status and Created: the controls on the right.
    expect(screen.getByText('Browser tab icon').parentElement!.parentElement).toHaveClass(
      'flex-row',
      'justify-between',
    );

    const file = new File(['png'], 'icon.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload a browser tab icon'), {
      target: { files: [file] },
    });
    expect(await screen.findByAltText('Your browser tab icon')).toHaveAttribute('src', ICON.url);
    expect(sent).toEqual([{ assetId: 'asset-1' }]);
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(screen.queryByAltText('Your browser tab icon')).not.toBeInTheDocument(),
    );
    expect(sent).toEqual([{ assetId: 'asset-1' }, { assetId: null }]);
  });

  it('makes initials like the live site', () => {
    expect(initials('Pool Pros')).toBe('PP');
    expect(initials('HabitFlow')).toBe('HA');
  });
});
