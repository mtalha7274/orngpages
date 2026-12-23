import { type CapabilityId, withRequirements } from '@repo/shared/app';
import {
  CreateProjectRequestSchema,
  IntakeAnswersSchema,
  IntakeDraftSchema,
  type Project,
} from '@repo/shared';
import { http, HttpResponse } from 'msw';
import { getMockDb, mockId, saveMockDb } from '../db';
import { notFound, validationError } from './responses';

const now = () => new Date().toISOString();
const findProject = (projectId: unknown) =>
  getMockDb().projects.find((project) => project.id === projectId);

export const projectHandlers = [
  // OFFER-PLAN OF4.4 / OF3.4: Cloud's usage meters and the chat's allowance notice, well under every allowance.
  http.get('*/api/v1/projects/:projectId/app/usage', ({ request }) => {
    const env = new URL(request.url).searchParams.get('env') === 'preview' ? 'preview' : 'live';
    return HttpResponse.json({
      env,
      records: { used: 12, limit: 25_000 },
      accounts: { used: 3, limit: 10_000 },
      storage: { used: 1_048_576, limit: 25 * 1024 ** 3 },
      emails: env === 'live' ? { used: 4, limit: 5000, debt: 0 } : null,
    });
  }),
  // SHARED-DATA-PLAN SD6: every project uses its own data unless a test says otherwise.
  http.get('*/api/v1/projects/:projectId/data-home', () =>
    HttpResponse.json({ home: null, linked: [], candidates: [], blocked: null, offered: true }),
  ),
  // CAPABILITIES-PLAN CB4: the ⌘K picker.
  http.get('*/api/v1/projects/:projectId/capabilities', ({ params }) => {
    const project = getMockDb().projects.find((p) => p.id === params.projectId);
    return HttpResponse.json({
      enabled: project?.capabilities ?? [],
      available: ['leads', 'database', 'users', 'files', 'secrets', 'store'],
    });
  }),
  http.post('*/api/v1/projects/:projectId/capabilities', async ({ params, request }) => {
    const project = getMockDb().projects.find((p) => p.id === params.projectId);
    const { capability } = (await request.json()) as { capability: CapabilityId };
    if (!project) return HttpResponse.json({ error: { code: 'NOT_FOUND' } }, { status: 404 });
    const enabled = withRequirements([...(project.capabilities ?? []), capability]);
    const added = enabled.filter((id) => !(project.capabilities ?? []).includes(id));
    project.capabilities = enabled;
    saveMockDb();
    return HttpResponse.json({ enabled, added });
  }),
  http.get('*/api/v1/projects', () => HttpResponse.json({ items: getMockDb().projects })),

  http.post('*/api/v1/projects', async ({ request }) => {
    const body = CreateProjectRequestSchema.safeParse(await request.json().catch(() => ({})));
    const id = mockId('project');
    const project: Project = {
      id,
      name: body.data?.name || 'My business',
      slug: `site-${id.slice(-6)}`,
      businessType: null,
      intakeAnswers: {},
      missingFacts: [],
      status: 'DRAFT',
      intakeCompletedAt: null,
      contentVersion: 0,
      liveContentVersion: null,
      liveUrl: null,
      customDomain: null,
      publishedAt: null,
      createdAt: now(),
      updatedAt: now(),
      capabilities: [],
    };
    getMockDb().projects.push(project);
    saveMockDb();
    return HttpResponse.json(project, { status: 201 });
  }),

  http.get('*/api/v1/projects/:projectId/settings', () =>
    HttpResponse.json({ owner: { name: 'Sam Owner', email: 'owner@example.com' }, transfer: null }),
  ),

  http.patch('*/api/v1/projects/:projectId', async ({ params, request }) => {
    const project = findProject(params.projectId);
    if (!project) return notFound();
    const body = (await request.json()) as { name: string };
    project.name = body.name.trim();
    project.updatedAt = now();
    saveMockDb();
    return HttpResponse.json(project);
  }),

  http.get('*/api/v1/projects/:projectId', ({ params }) => {
    const project = findProject(params.projectId);
    return project ? HttpResponse.json(project) : notFound();
  }),

  http.patch('*/api/v1/projects/:projectId/intake', async ({ params, request }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const parsed = IntakeDraftSchema.safeParse(await request.json());
    if (!parsed.success) {
      return validationError(parsed.error);
    }
    const { contact, ...rest } = parsed.data;
    project.intakeAnswers = {
      ...project.intakeAnswers,
      ...rest,
      ...(contact ? { contact: { ...project.intakeAnswers.contact, ...contact } } : {}),
    };
    if (rest.businessName) {
      project.name = rest.businessName;
    }
    if (rest.businessType) {
      project.businessType = typeof rest.businessType === 'string' ? rest.businessType : 'other';
    }
    project.updatedAt = now();
    saveMockDb();
    return HttpResponse.json(project);
  }),

  http.post('*/api/v1/projects/:projectId/intake/complete', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    // MF1.5, as the server: with the AI chat off the project opens in the builder as it is.
    const chatOff = getMockDb().session?.user.builderChat === false;
    const parsed = IntakeAnswersSchema.safeParse(project.intakeAnswers);
    if (!chatOff && !parsed.success) {
      return validationError(parsed.error);
    }
    project.intakeCompletedAt ??= now();
    saveMockDb();
    return HttpResponse.json({ ok: true });
  }),
];
