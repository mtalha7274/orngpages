import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { apiUrl, buildProject, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { renderApp } from '@/test/render-app';

const currentUrl = (app: ReturnType<typeof renderApp>) => app.url();

describe('app routes', () => {
  it('sends signed-out visitors to login and remembers where they were going', async () => {
    const app = renderApp('/account');

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(currentUrl(app)).toBe('/login?next=%2Faccount');
    await waitFor(() => expect(document.title).toBe('Log in · OrngPages'));
  });

  it('sends signed-in owners from guest pages to their next destination', async () => {
    useAuthStore.getState().setSession(testSession);
    const app = renderApp('/login?next=%2Faccount');

    expect(await screen.findByRole('heading', { name: 'Profile' })).toBeInTheDocument();
    expect(currentUrl(app)).toBe('/account');
  });

  it('opens the projects page for an owner without projects', async () => {
    useAuthStore.getState().setSession(testSession);
    server.use(http.get(apiUrl('/projects'), () => HttpResponse.json({ items: [] })));
    const app = renderApp('/');

    expect(await screen.findByRole('heading', { name: 'No projects yet' })).toBeInTheDocument();
    expect(currentUrl(app)).toBe('/projects');
  });

  it('opens the builder for an owner whose site already has a design', async () => {
    useAuthStore.getState().setSession(testSession);
    server.use(
      http.get(apiUrl('/projects'), () => HttpResponse.json({ items: [buildProject()] })),
      http.get(apiUrl('/projects/project-1'), () => HttpResponse.json(buildProject())),
    );
    const app = renderApp('/');

    expect(await screen.findByRole('heading', { name: 'Builder' })).toBeInTheDocument();
    expect(currentUrl(app)).toBe('/projects/project-1');
  });

  it("shows the 404 page for a project the owner can't access", async () => {
    useAuthStore.getState().setSession(testSession);
    server.use(
      http.get(apiUrl('/projects/someone-elses'), () =>
        HttpResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 }),
      ),
    );
    renderApp('/projects/someone-elses');

    expect(
      await screen.findByRole('heading', { name: "We couldn't find that page" }),
    ).toBeInTheDocument();
  });

  it('tells a paused member why the shared project is closed (TEAMS-PLAN TM8.4)', async () => {
    useAuthStore.getState().setSession(testSession);
    server.use(
      http.get(apiUrl('/projects/shared-paused'), () =>
        HttpResponse.json(
          {
            error: {
              code: 'TEAM_PAUSED',
              message: 'Paused',
              details: { ownerName: 'Pat' },
            },
          },
          { status: 403 },
        ),
      ),
    );
    renderApp('/projects/shared-paused');

    expect(
      await screen.findByRole('heading', { name: 'This project is paused for you' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Pat’s plan doesn’t include a team right now/)).toBeInTheDocument();
  });

  it('shows the 404 page for unknown URLs', async () => {
    renderApp('/definitely/not/a/page');

    expect(
      await screen.findByRole('heading', { name: "We couldn't find that page" }),
    ).toBeInTheDocument();
  });
});
