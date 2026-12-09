import type { Project } from '@repo/shared';

import {
  type AgentSession,
  type ChangeSet,
  type ChatCard,
  type AgentUIMessage,
  SubmitMessageRequestSchema,
} from '@repo/shared/agent';
import type { UIMessageChunk } from 'ai';
import { http, HttpResponse } from 'msw';
import { env } from '@/lib/env';
import { getMockDb, mockId, saveMockDb } from '../db';
import { conflictError, notFound, validationError } from './responses';

const findProject = (projectId: unknown) =>
  getMockDb().projects.find((project) => project.id === projectId);

const now = () => new Date().toISOString();

interface ToolPlan {
  toolCallId: string;
  name: string;
  label: string;
  summary: string;
}

interface TurnPlan {
  assistantText: string;
  tool?: ToolPlan;
  options?: { question: string; options: { id: string; label: string }[]; allowFreeText: boolean };
  card?: ChatCard;
}

const VAGUE_FEEDBACK = /don'?t like|not (quite )?right|something.?s off|change it\b/i;

function buildTurnPlan(project: Project, message: string, hasOptionId: boolean): TurnPlan {
  const text = message.toLowerCase();

  if (!hasOptionId && /\bphoto|picture|image/.test(text)) {
    const photos = Array.from({ length: 6 }, (_, index) => ({
      id: mockId('photo'),
      url: `https://picsum.photos/seed/${project.id}-${index}/480/480`,
      photographer: `Photographer ${index + 1}`,
    }));
    return {
      assistantText: 'Here are a few photos that could work. Tap one to use it.',
      card: { kind: 'stock_photos', photos },
    };
  }

  if (!hasOptionId && /\bdomain\b/.test(text)) {
    const connection = getMockDb().domains[project.id];
    return {
      assistantText: "Here's your domain status.",
      card: {
        kind: 'domain',
        hostname: connection?.hostname ?? `${project.slug}.lvh.me`,
        status: !connection
          ? 'VERIFIED'
          : connection.status === 'CONNECTED'
            ? 'VERIFIED'
            : connection.status === 'MISCONFIGURED'
              ? 'FAILED'
              : 'PENDING',
        records: connection
          ? [
              { type: 'A', name: '@', value: '203.0.113.10' },
              { type: 'CNAME', name: 'www', value: `sites.${env.VITE_ROOT_DOMAIN}` },
            ]
          : [],
        guideUrl: `/projects/${project.id}/domain`,
      },
    };
  }

  if (!hasOptionId && /\bpublish|go live|make.*live\b/.test(text)) {
    const db = getMockDb();
    if (!db.subscription.entitled) {
      return {
        assistantText: "You'll need to subscribe before your site can go live.",
        card: {
          kind: 'payment_required',
          priceLabel: 'From $20/month, billed yearly',
          features: [
            'Live at your own address',
            'Unlimited changes with OrngPages',
            'Leads straight to your inbox',
            'Connect your own domain',
          ],
        },
      };
    }
    const changeSets = (db.changeSets[project.id] ?? []).filter(
      (changeSet) => !changeSet.revertedAt,
    );
    const url = `http://${project.slug}.lvh.me`;
    const publishedAt = now();
    const deployment = {
      id: mockId('deploy'),
      projectId: project.id,
      status: 'LIVE' as const,
      url,
      createdAt: publishedAt,
      publishedBy: 'AI' as const,
      changeSummaries: changeSets.map((changeSet) => changeSet.summary),
      isRollback: false,
      restorable: true,
      error: null,
      contentVersionAtDeploy: project.contentVersion,
    };
    db.deployments[project.id] ??= [];
    db.deployments[project.id]!.push(deployment);
    project.liveContentVersion = project.contentVersion;
    project.liveUrl = url;
    project.status = 'PUBLISHED';
    project.publishedAt = publishedAt;
    project.updatedAt = publishedAt;
    return {
      assistantText: 'Done! Your site is live.',
      card: { kind: 'publish', url, publishedAt },
    };
  }

  if (!hasOptionId && VAGUE_FEEDBACK.test(text)) {
    return {
      assistantText: 'No problem, what should be different?',
      options: {
        question: 'What should be different?',
        options: [
          { id: 'opt-colors', label: 'The colors' },
          { id: 'opt-layout', label: 'The layout' },
          { id: 'opt-wording', label: 'The wording' },
        ],
        allowFreeText: true,
      },
    };
  }

  const toolCallId = mockId('tool');
  return {
    assistantText: `Done! I've updated your site based on "${message}".`,
    tool: {
      toolCallId,
      name: 'update_section',
      label: 'Updating your site…',
      summary: 'Updated your site',
    },
  };
}

const encoder = new TextEncoder();

/** A run's scripted UI chunks, served once by the stream endpoint (unit tests only; the app never uses MSW). */
const pendingRuns = new Map<string, UIMessageChunk[]>();

function sessionsFor(projectId: string): AgentSession[] {
  const db = getMockDb();
  db.chatSessions[projectId] ??= [
    {
      id: `chat-${projectId}`,
      projectId,
      title: 'New chat',
      status: 'ACTIVE',
      lastActivityAt: now(),
      createdAt: now(),
      hasRunning: false,
      hasQueued: false,
    },
  ];
  return db.chatSessions[projectId];
}

/** The project's first chat: where the welcome message after applying a design lands (F5.4.2). */
export function defaultSessionId(projectId: string): string {
  return sessionsFor(projectId)[0]!.id;
}

function scriptRun(
  runId: string,
  plan: TurnPlan,
  changeSetId: string | null,
  contentVersion: number | null,
  affectedSectionIds: string[],
): { chunks: UIMessageChunk[]; message: AgentUIMessage } {
  const parts: AgentUIMessage['parts'] = [];
  const chunks: UIMessageChunk[] = [
    {
      type: 'start',
      messageId: runId,
      messageMetadata: { createdAt: now(), runId, status: 'streaming' },
    },
  ];
  if (plan.tool) {
    const running = {
      toolCallId: plan.tool.toolCallId,
      label: plan.tool.label,
      status: 'running' as const,
      summary: null,
      changeSetId: null,
      affectedSectionIds: [],
      before: null,
      after: null,
      undone: false,
    };
    const done = {
      ...running,
      status: 'done' as const,
      summary: plan.tool.summary,
      changeSetId,
      affectedSectionIds,
    };
    chunks.push({ type: 'data-step', id: plan.tool.toolCallId, data: running });
    if (changeSetId && contentVersion !== null) {
      chunks.push({
        type: 'data-page-updated',
        data: {
          contentVersion,
          changeSetId,
          affectedSectionIds,
          themeChanged: false,
          settingsChanged: false,
        },
        transient: true,
      });
    }
    chunks.push({ type: 'data-step', id: plan.tool.toolCallId, data: done });
    parts.push({ type: 'data-step', id: plan.tool.toolCallId, data: done });
  }
  chunks.push(
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: plan.assistantText },
    { type: 'text-end', id: 'text-1' },
  );
  parts.push({ type: 'text', text: plan.assistantText, state: 'done' });
  if (plan.options) {
    const options = {
      multiSelect: false,
      ...plan.options,
      answeredOptionId: null,
      answeredOptionIds: [],
      planner: false,
    };
    chunks.push({ type: 'data-options', id: `options-${runId}`, data: options });
    parts.push({ type: 'data-options', id: `options-${runId}`, data: options });
  }
  if (plan.card) {
    chunks.push({ type: 'data-card', id: `card-${runId}`, data: plan.card });
    parts.push({ type: 'data-card', id: `card-${runId}`, data: plan.card });
  }
  chunks.push({ type: 'finish' });
  return {
    chunks,
    message: {
      id: runId,
      role: 'assistant',
      parts,
      metadata: {
        createdAt: now(),
        runId,
        status: 'complete',
        sectionRefs: [],
        attachmentAssetIds: [],
        textFiles: [],
        optionId: null,
      },
    },
  };
}

function sseResponse(runId: string, chunks: UIMessageChunk[]): Response {
  const body = [
    ...chunks.map((chunk, index) => `id: ${runId}:${index}\ndata: ${JSON.stringify(chunk)}\n\n`),
    `id: ${runId}:end\ndata: [DONE]\n\n`,
  ].join('');
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(body));
        controller.close();
      },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'x-orngpages-run-id': runId },
    },
  );
}

export const agentHandlers = [
  http.get('*/api/v1/projects/:projectId/sessions', ({ params }) => {
    const project = findProject(params.projectId);
    return project ? HttpResponse.json({ items: sessionsFor(project.id) }) : notFound();
  }),

  http.post('*/api/v1/projects/:projectId/sessions', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    const session: AgentSession = {
      id: mockId('chat'),
      projectId: project.id,
      title: 'New chat',
      status: 'ACTIVE',
      lastActivityAt: now(),
      createdAt: now(),
      hasRunning: false,
      hasQueued: false,
    };
    sessionsFor(project.id).unshift(session);
    saveMockDb();
    return HttpResponse.json(session, { status: 201 });
  }),

  http.get('*/api/v1/projects/:projectId/sessions/:sessionId/messages', ({ params, request }) => {
    const all = getMockDb().chatMessages[String(params.sessionId)] ?? [];
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get('limit') ?? '30');
    const before = url.searchParams.get('before');
    const beforeIndex = before ? all.findIndex((message) => message.id === before) : all.length;
    const endIndex = beforeIndex === -1 ? all.length : beforeIndex;
    const startIndex = Math.max(0, endIndex - limit);
    const items = all.slice(startIndex, endIndex);
    return HttpResponse.json({ items, nextCursor: startIndex > 0 ? (items[0]?.id ?? null) : null });
  }),

  http.get('*/api/v1/projects/:projectId/sessions/:sessionId/stream', ({ request }) => {
    const runId = new URL(request.url).searchParams.get('runId');
    const chunks = runId ? pendingRuns.get(runId) : undefined;
    if (!runId || !chunks) {
      return new HttpResponse(null, { status: 204 });
    }
    pendingRuns.delete(runId);
    return sseResponse(runId, chunks);
  }),

  http.post(
    '*/api/v1/projects/:projectId/sessions/:sessionId/messages',
    async ({ params, request }) => {
      const project = findProject(params.projectId);
      if (!project) {
        return notFound();
      }
      const parsed = SubmitMessageRequestSchema.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) {
        return validationError(parsed.error, "That message couldn't be sent.");
      }
      const { message } = parsed.data;
      const sessionId = String(params.sessionId);
      const db = getMockDb();
      const history = (db.chatMessages[sessionId] ??= []);

      if (message.optionId) {
        for (const entry of history) {
          for (const part of entry.parts) {
            if (
              part.type === 'data-options' &&
              part.data.options.some((option) => option.id === message.optionId)
            ) {
              part.data.answeredOptionId = message.optionId;
            }
          }
        }
      }

      const plan = buildTurnPlan(project, message.text, Boolean(message.optionId));
      const runId = mockId('run');
      let contentVersion: number | null = null;
      let changeSetId: string | null = null;
      const currentPage = db.pages[project.id];
      const affectedSectionIds = currentPage?.sections[0] ? [currentPage.sections[0].id] : [];
      if (plan.tool && currentPage) {
        contentVersion = project.contentVersion + 1;
        changeSetId = mockId('changeset');
        const changeSet: ChangeSet = {
          id: changeSetId,
          summary: plan.tool.summary,
          createdAt: now(),
          revertedAt: null,
        };
        db.changeSets[project.id] ??= [];
        db.changeSets[project.id]!.push(changeSet);
        project.contentVersion = contentVersion;
        project.updatedAt = now();
        db.pages[project.id] = { ...currentPage, contentVersion };
      }

      history.push({
        id: message.id,
        role: 'user',
        parts: [{ type: 'text', text: message.text }],
        metadata: {
          createdAt: now(),
          runId,
          status: 'complete',
          sectionRefs: message.sectionRefs,
          attachmentAssetIds: message.attachmentAssetIds,
          textFiles: (message.textFiles ?? []).map((file) => ({
            id: file.id,
            name: file.name,
            mediaType: file.mediaType,
            chars: file.text.length,
            lines: file.text.split('\n').length,
            outlined: false,
          })),
          optionId: message.optionId,
        },
      });
      const scripted = scriptRun(runId, plan, changeSetId, contentVersion, affectedSectionIds);
      history.push(scripted.message);
      pendingRuns.set(runId, scripted.chunks);
      saveMockDb();
      return HttpResponse.json(
        { runId, disposition: 'started', queuePosition: null },
        { status: 202 },
      );
    },
  ),

  http.post('*/api/v1/projects/:projectId/runs/:runId/abort', () =>
    HttpResponse.json({ ok: true }),
  ),
  // CODE-SITE-PLAN C6: the compiled site for the sandboxed preview (jsdom never runs it).
  http.get('*/api/v1/projects/:projectId/code/preview', ({ params }) => {
    const project = findProject(params.projectId);
    if (!project) {
      return notFound();
    }
    return HttpResponse.json({
      versionId: 'version-1',
      contentVersion: project.contentVersion,
      js: 'var __ORNGPAGES_SITE__ = { pages: {}, Layout: null };',
      css: '',
      fontsUrl: '',
      manifest: {
        name: project.name,
        locale: 'en',
        pages: [{ path: '/', file: 'src/pages/Home.tsx', title: project.name, inNav: true }],
      },
      vendorUrl: '/code-runtime/vendor.test.js',
    });
  }),
  http.get('*/api/v1/projects/:projectId/runs/active', () =>
    HttpResponse.json({ running: null, queued: [], awaitingApproval: [] }),
  ),
  http.post('*/api/v1/projects/:projectId/code/versions/:changeSetId/revert', ({ params }) => {
    const project = findProject(params.projectId);
    const db = getMockDb();
    const changeSets = db.changeSets[String(params.projectId)] ?? [];
    const last = changeSets.at(-1);
    if (!project || !last) {
      return notFound();
    }
    if (last.id !== params.changeSetId || last.revertedAt !== null) {
      return conflictError('REVERT_CONFLICT', 'This was changed again later.');
    }
    last.revertedAt = now();
    project.contentVersion += 1;
    const page = db.pages[project.id];
    if (!page) {
      return notFound();
    }
    db.pages[project.id] = { ...page, contentVersion: project.contentVersion };
    saveMockDb();
    return HttpResponse.json({ ok: true, contentVersion: project.contentVersion });
  }),

  http.post('*/api/v1/projects/:projectId/code/versions/:changeSetId/redo', ({ params }) => {
    const project = findProject(params.projectId);
    const db = getMockDb();
    const changeSets = db.changeSets[String(params.projectId)] ?? [];
    const last = changeSets.at(-1);
    if (!project || !last) {
      return notFound();
    }
    if (last.id !== params.changeSetId || last.revertedAt === null) {
      return conflictError('REVERT_CONFLICT', 'This was changed again later.');
    }
    last.revertedAt = null;
    project.contentVersion += 1;
    const page = db.pages[project.id];
    if (!page) {
      return notFound();
    }
    db.pages[project.id] = { ...page, contentVersion: project.contentVersion };
    saveMockDb();
    return HttpResponse.json({ ok: true, contentVersion: project.contentVersion });
  }),
];
