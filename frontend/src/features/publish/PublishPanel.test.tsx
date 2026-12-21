import { PUBLISH_SAFETY_CODES, PUBLISH_SAFETY_MESSAGES } from '@repo/shared/publish';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { edition } from '@/edition/registry';
import { getMockDb } from '@/test/msw/db';
import { server } from '@/test/msw/server';
import { buildProject, testSession } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { PublishPanel } from './PublishPanel';

/** SECURITY-FIXES-PLAN SF1.4: a publish the scam check stops shows a calm state, and never which rule. */
describe('PublishPanel, when the scam check stops a publish', () => {
  const live = buildProject({
    status: 'PUBLISHED',
    contentVersion: 4,
    liveContentVersion: 3,
    liveUrl: 'https://crystal-clear-pools.orng.site',
    publishedAt: '2026-10-01T10:00:00.000Z',
  });

  function refuse(code: string, message: string, status = 422) {
    server.use(
      http.post('*/api/v1/projects/:projectId/deployments', () =>
        HttpResponse.json({ error: { code, message } }, { status }),
      ),
    );
    renderWithProviders(<PublishPanel project={live} onClose={() => {}} autoStart />, {
      session: testSession,
    });
  }

  it('says the site is being reviewed and the live one stays up', async () => {
    refuse(PUBLISH_SAFETY_CODES.held, PUBLISH_SAFETY_MESSAGES.held);
    expect(await screen.findByText(/We're reviewing your site/)).toBeInTheDocument();
    expect(screen.getByText(/your current site stays up meanwhile/)).toBeInTheDocument();
  });

  it('says plainly when a site is blocked', async () => {
    refuse(PUBLISH_SAFETY_CODES.blocked, PUBLISH_SAFETY_MESSAGES.blocked);
    expect(await screen.findByText(PUBLISH_SAFETY_MESSAGES.blocked)).toBeInTheDocument();
  });

  it('gives the reason when the plan’s live-site limit stops a publish, not “something went wrong” (2026-12-13)', async () => {
    const message =
      'You have 5 live projects, the fair-use limit on your plan. Take one offline first, or contact us to raise it.';
    refuse('LIVE_PROJECT_LIMIT', message, 409);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See your projects' })).toHaveAttribute(
      'href',
      '/projects',
    );
    expect(screen.queryByText(/Something went wrong on our end/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('still offers Try again when the server failed', async () => {
    refuse('INTERNAL', 'Boom', 500);
    expect(await screen.findByText(/Something went wrong on our end/)).toBeInTheDocument();
  });
});

/** 2026-12-08: a live site's address can change, and the popover ends with the project's own domain. */
describe('PublishPanel, address and domain', () => {
  const live = buildProject({
    slug: 'brew-lane',
    status: 'PUBLISHED',
    contentVersion: 3,
    liveContentVersion: 3,
    liveUrl: 'https://brew-lane.orng.site',
    publishedAt: '2026-10-01T10:00:00.000Z',
  });

  it('changes a live site address in a popup that checks it is free', async () => {
    getMockDb().projects.push(live);
    let saved: string | null = null;
    server.use(
      http.patch('*/api/v1/projects/:projectId/slug', async ({ request }) => {
        saved = ((await request.json()) as { slug: string }).slug;
        return HttpResponse.json({ ...live, slug: saved });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<PublishPanel project={live} onClose={() => {}} />, {
      session: testSession,
    });
    await user.click(screen.getByRole('button', { name: 'Change address' }));
    const field = await screen.findByRole('textbox', { name: 'New address' });
    expect(screen.getByRole('button', { name: 'Save address' })).toBeDisabled();
    await user.clear(field);
    await user.type(field, 'brew-lane-lahore');
    expect(await screen.findByText(/brew-lane-lahore\..* is available/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(saved).toBe('brew-lane-lahore'));
  });

  // OPEN-SOURCE-PLAN OS1.3.7: plans are the hosted product's; a self-hosted owner can always use a domain.
  it.skipIf(!edition().billing)('offers Upgrade for a domain on Free', async () => {
    renderWithProviders(<PublishPanel project={live} onClose={() => {}} />, {
      session: testSession,
    });
    expect(await screen.findByRole('link', { name: 'Upgrade' })).toHaveAttribute(
      'href',
      '/billing#plans',
    );
  });

  it('links to the domain settings with a plan', async () => {
    getMockDb().subscription = { ...getMockDb().subscription, entitled: true };
    renderWithProviders(<PublishPanel project={live} onClose={() => {}} />, {
      session: testSession,
    });
    expect(await screen.findByRole('link', { name: /Use your own domain/ })).toHaveAttribute(
      'href',
      `/projects/${live.id}/settings#domains`,
    );
  });
});

/** EXTERNAL-BACKEND-PLAN EB4.7: a project on the owner's own Supabase. */
describe('PublishPanel, on Supabase', () => {
  const live = buildProject({
    status: 'PUBLISHED',
    contentVersion: 4,
    liveContentVersion: 3,
    liveUrl: 'https://notes.orng.site',
    publishedAt: '2026-10-01T10:00:00.000Z',
  });

  it('says what to know and who can see what, before it goes live', async () => {
    server.use(
      http.get('*/api/v1/projects/:projectId/publish-readiness', () =>
        HttpResponse.json({
          blocking: [],
          warnings: [
            { code: 'NO_CONTACT_INFO', message: 'Add a phone number.' },
            { code: 'SUPABASE_FREE_PLAN', message: 'Supabase’s free plan pauses a project.' },
          ],
          whoCanSeeWhat: [
            { table: 'team_notes', read: 'own', add: 'signed-in', change: 'own', remove: 'nobody' },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<PublishPanel project={live} onClose={() => {}} />, {
      session: testSession,
    });
    expect(await screen.findByText(/free plan pauses/)).toBeInTheDocument();
    expect(screen.queryByText('Add a phone number.')).not.toBeInTheDocument();
    const fold = screen.getByRole('button', { name: /Who can see your visitors/ });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    await user.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('team notes')).toBeInTheDocument();
    expect(screen.getByText('Every signed-in visitor')).toBeInTheDocument();
  });

  it('gives the real reason when an open table stops it', async () => {
    const message = 'The table notes has no access rules, so anyone could read it.';
    server.use(
      http.post('*/api/v1/projects/:projectId/deployments', () =>
        HttpResponse.json({ error: { code: 'NOT_READY', message } }, { status: 422 }),
      ),
    );
    renderWithProviders(<PublishPanel project={live} onClose={() => {}} autoStart />, {
      session: testSession,
    });
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/stops it from loading/)).not.toBeInTheDocument();
  });
});
