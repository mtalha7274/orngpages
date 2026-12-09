import type { Project } from '@repo/shared';
import type { Deployment, DeploymentStatus } from '@repo/shared/publish';
import { http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import { getMockDb, mockId, saveMockDb } from '../db';
import { conflictError, notFound } from './responses';

const now = () => new Date().toISOString();
const findProject = (projectId: unknown) =>
  getMockDb().projects.find((project) => project.id === projectId);

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/;
const RESERVED_SLUGS = new Set(['www', 'app', 'api', 'admin', 'sites']);

function siteUrl(slug: string): string {
  const port = env.VITE_SITES_PORT ? `:${env.VITE_SITES_PORT}` : '';
  return `http://${slug}.${env.VITE_ROOT_DOMAIN}${port}`;
}

function slugTaken(slug: string, exceptProjectId: string): boolean {
  return (
    RESERVED_SLUGS.has(slug) ||
    getMockDb().projects.some((project) => project.id !== exceptProjectId && project.slug === slug)
  );
}

/** Mutates `deployment` (and, once it lands, `project`) based on elapsed time — no backend to push real events. */
function advance(deployment: Deployment, project: Project) {
  if (deployment.status === 'LIVE' || deployment.status === 'FAILED') {
    return;
  }
  const elapsedMs = Date.now() - Date.parse(deployment.createdAt);
  const next: DeploymentStatus =
    elapsedMs < 700 ? 'PREPARING' : elapsedMs < 2000 ? 'BUILDING' : 'LIVE';
  if (next === deployment.status) {
    return;
  }
  deployment.status = next;
  if (next === 'LIVE') {
    const record = deployment as Deployment & { contentVersionAtDeploy: number };
    project.liveContentVersion = record.contentVersionAtDeploy;
    project.liveUrl = deployment.url;
    project.status = 'PUBLISHED';
    project.publishedAt = now();
    project.updatedAt = now();
    saveMockDb();
  }
}

export const publishHandlers = [
  http.get('*/api/v1/projects/:projectId/publish-readiness', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const page = getMockDb().pages[project.id];
    const blocking: string[] = [];
    if (!page || page.sections.filter((section) => section.isVisible).length === 0) {
      blocking.push('Your site needs at least one section before it can go live.');
    }
    const warnings: { code: string; message: string }[] = [];
    const contact = project.intakeAnswers.contact;
    if (!contact?.phone && !contact?.email) {
      warnings.push({
        code: 'no-contact',
        message: 'Add a phone number or email so leads can reach you.',
      });
    }
    if (page?.sections.some((section) => section.type === 'testimonials')) {
      warnings.push({
        code: 'sample-reviews',
        message: 'Your testimonials are sample reviews. Swap in real ones before you publish.',
      });
    }
    return HttpResponse.json({ blocking, warnings });
  }),

  http.get('*/api/v1/projects/:projectId/slug-availability', ({ params, request }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const slug = (new URL(request.url).searchParams.get('slug') ?? '').toLowerCase();
    const valid = SLUG_PATTERN.test(slug);
    const available = valid && !slugTaken(slug, project.id);
    const suggestions = !available && slug ? [`${slug}-co`, `${slug}-site`, `${slug}-1`] : [];
    return HttpResponse.json({ available, suggestions });
  }),

  http.patch('*/api/v1/projects/:projectId/slug', async ({ params, request }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const body = (await request.json().catch(() => ({}))) as { slug?: string };
    const slug = (body.slug ?? '').toLowerCase();
    if (!SLUG_PATTERN.test(slug)) {
      return conflictError('SLUG_INVALID', 'Use lowercase letters, numbers and hyphens only.');
    }
    if (slugTaken(slug, project.id)) {
      return conflictError('SLUG_TAKEN', 'That address is already taken.');
    }
    project.slug = slug;
    project.updatedAt = now();
    saveMockDb();
    return HttpResponse.json(project);
  }),

  http.post('*/api/v1/projects/:projectId/deployments', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const db = getMockDb();
    const changeSets = (db.changeSets[project.id] ?? []).filter(
      (changeSet) => !changeSet.revertedAt,
    );
    const deployment: Deployment & { contentVersionAtDeploy: number } = {
      id: mockId('deploy'),
      projectId: project.id,
      status: 'PREPARING',
      url: siteUrl(project.slug),
      createdAt: now(),
      publishedBy: 'OWNER',
      changeSummaries: changeSets.map((changeSet) => changeSet.summary),
      isRollback: false,
      restorable: true,
      error: null,
      contentVersionAtDeploy: project.contentVersion,
    };
    db.deployments[project.id] ??= [];
    db.deployments[project.id]!.push(deployment);
    saveMockDb();
    return HttpResponse.json(deployment, { status: 201 });
  }),

  http.get('*/api/v1/deployments/:deploymentId', ({ params }) => {
    const db = getMockDb();
    for (const [projectId, list] of Object.entries(db.deployments)) {
      const deployment = list.find((entry) => entry.id === params.deploymentId);
      const project = findProject(projectId);
      if (deployment && project) {
        advance(deployment, project);
        return HttpResponse.json(deployment);
      }
    }
    return notFound();
  }),

  http.post('*/api/v1/projects/:projectId/unpublish', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    project.status = 'UNPUBLISHED';
    project.liveUrl = null;
    project.updatedAt = now();
    saveMockDb();
    return HttpResponse.json(project);
  }),
];
