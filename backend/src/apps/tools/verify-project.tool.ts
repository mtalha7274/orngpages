/* oxlint-disable no-await-in-loop -- Database transactions, dependent workflows and browser journeys require ordered operations. */
import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { chromium, type BrowserContext, type Locator, type Page } from 'playwright';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import {
  AppAuthSchema,
  AppSchemaSchema,
  AppExpressionSchema,
  checkRecordInput,
  UMBRELLA_REQUIREMENT_ID,
  type AppAuth,
  type AppExpression,
  type AppUser,
  type ProjectRequirement,
} from '@repo/shared/app';
import { expression } from '../runtime/expression';
import { BACKEND_CONFIG_PATH, backendOf, supabaseOrigin } from '@repo/shared/backend';
import { AgentTool } from '../../chat/tools/agent-tool.decorator';
import type {
  AgentTool as IAgentTool,
  ToolContext,
  ToolResult,
} from '../../chat/tools/agent-tool.interface';
import { StorageService } from '../../storage/storage.service';
import { ProjectEntity } from '../../database/entities';
import { AppConfigService } from '../../config/app-config.service';
import { previewUrlFor } from '../../preview/preview-token';
import { AppDbService } from '../app-db.service';
import { tokenHash } from '../runtime/runtime-auth.service';
import { statePut, stateDelete, verificationKey } from '../runtime/runtime-state';

const Step = z.object({
  actor: z.number().int().min(0).max(2).default(0),
  op: z.enum(['goto', 'fill', 'click', 'select', 'file', 'text', 'absent', 'reload', 'records']),
  target: z.string().max(500).optional(),
  value: z.string().max(2000).optional(),
  count: z.number().int().min(0).max(100).optional(),
});
const Input = z.object({
  roles: z.array(z.string().max(40)).length(3).optional(),
  fixtures: z
    .array(
      z.object({
        collection: z.string().max(40),
        values: AppExpressionSchema,
        actor: z.number().int().min(0).max(2).default(0),
      }),
    )
    .max(20)
    .optional(),
  journeys: z
    .array(
      z.object({
        name: z.string().max(80).optional(),
        requirementId: z.string().max(60).optional(),
        steps: z.array(Step).min(2).max(40),
      }),
    )
    .min(1)
    .max(8),
});

type JourneyStep = z.infer<typeof Step>;

/** The page a goto opens, however the model wrote it: "/profile", "profile", a full preview URL, or in `value`. */
export function routeOf(step: Pick<JourneyStep, 'target' | 'value'>): string | null {
  let path = (step.target ?? step.value ?? '').trim();
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      path = `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return null;
    }
  }
  if (path.startsWith('//')) return null;
  return path.startsWith('/') ? path : `/${path}`;
}

/** The text a text or absent step looks for (models put it in either field). */
const textOf = (step: Pick<JourneyStep, 'target' | 'value'>) => step.value ?? step.target ?? '';

/**
 * What stops a journey from running at all, each said with the fix, for every journey before a browser starts.
 * Only the shape: the Kindred and dating-app builds (2026-10-16) spent most of their calls on coverage rules
 * (a second actor, a reload, a live update) and never got to test anything.
 */
export function journeyProblems(steps: readonly JourneyStep[]): string[] {
  const problems: string[] = [];
  steps.forEach((step, index) => {
    const at = `step ${index + 1} (${step.op})`;
    if (step.op === 'goto' && !routeOf(step))
      problems.push(`${at}: give the page, e.g. {"op":"goto","target":"/profile"}`);
    if ((step.op === 'fill' || step.op === 'click' || step.op === 'select') && !step.target)
      problems.push(
        `${at}: give a target: the button, link or field label text, or a CSS selector`,
      );
    if (step.op === 'select' && !step.value) problems.push(`${at}: give the option in value`);
    if ((step.op === 'text' || step.op === 'absent') && !textOf(step))
      problems.push(`${at}: give the text in value`);
    if (step.op === 'records' && (!(step.target ?? step.value) || step.count === undefined))
      problems.push(`${at}: give the collection in target and the expected count`);
  });
  if (!steps.some((step) => step.op === 'text' || step.op === 'absent' || step.op === 'records'))
    problems.push('add a check, e.g. {"op":"text","value":"Profile saved"}');
  return problems;
}

const TAG_SELECTOR =
  /^(a|button|input|textarea|select|form|img|label|h[1-6]|li|ul|ol|section|main|nav|header|footer|article|p|span|div)$/i;

/** A CSS (or Playwright) selector, or else the visible name of a button or link, or a field's label or placeholder. */
export function looksLikeSelector(target: string): boolean {
  return /[#.[\]>:=*]/.test(target) || TAG_SELECTOR.test(target.trim());
}

function locate(page: Page, target: string, kind: 'action' | 'field'): Locator {
  if (looksLikeSelector(target)) return page.locator(target).first();
  const name = target.trim();
  return (
    kind === 'field'
      ? page.getByLabel(name).or(page.getByPlaceholder(name))
      : page
          .getByRole('button', { name })
          .or(page.getByRole('link', { name }))
          .or(page.getByText(name, { exact: true }))
  ).first();
}

/** A 1×1 PNG for file steps on image inputs that send no data: URL. */
const TINY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function uploadFile(value: string | undefined, accept: string | null) {
  const data = /^data:([\w.+-]+\/[\w.+-]+)?(;base64)?,(.*)$/s.exec(value ?? '');
  if (data) {
    const mimeType = data[1] ?? 'text/plain';
    return {
      name: `verification.${mimeType.split('/')[1]?.replace(/\W/g, '') || 'txt'}`,
      mimeType,
      buffer: data[2] ? Buffer.from(data[3]!, 'base64') : Buffer.from(decodeURIComponent(data[3]!)),
    };
  }
  if (!accept || /image/.test(accept))
    return {
      name: 'verification.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG, 'base64'),
    };
  return {
    name: 'verification.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(value ?? 'Verification attachment'),
  };
}

export function verificationRoles(auth: AppAuth | undefined, requested?: string[]): string[] {
  const roles = requested ?? Array.from({ length: 3 }, () => auth?.defaultRole ?? 'member');
  if (
    roles.length !== 3 ||
    roles.some((role) => role === 'owner' || !(auth?.roles ?? ['member']).includes(role))
  )
    throw new Error('Verification roles must be declared in app/auth.json');
  return roles;
}

/** `{{actors.0.id}}` and friends, anywhere in a fixture's values (plain strings as well as expressions). */
function expandDeep(value: unknown, expand: (text: string) => string): unknown {
  if (typeof value === 'string') return expand(value);
  if (Array.isArray(value)) return value.map((item) => expandDeep(item, expand));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, expandDeep(item, expand)]),
    );
  return value;
}

/**
 * EXTERNAL-BACKEND-PLAN EB4.8: the owner's own Supabase knows nothing of our test members, and its data is the real
 * one: preview and live share it. So those tests are a stranger's: what shows, and what mustn't.
 */
export function signedOutOnly(input: z.infer<typeof Input>): string | null {
  const steps = input.journeys.flatMap((journey) => journey.steps);
  if (input.roles || input.fixtures || steps.some((step) => step.op === 'records')) {
    return 'This project’s data is in the owner’s Supabase, where every actor is a signed-out visitor: leave out roles, fixtures and records steps, and check what a page shows (text, absent). Check rows with query_database. The preview uses the real data, so don’t submit forms that send or save something the owner wouldn’t want.';
  }
  return null;
}

/** A call to the app's API or to its Supabase, live streams aside (they stay open). */
function isApi(url: string, backend: string | null): boolean {
  const { origin, pathname: path } = new URL(url);
  if (backend !== null && origin === backend) return true;
  return path.startsWith('/_api/v1/') && !path.startsWith('/_api/v1/live/');
}

/** Playwright's first line plus what it was waiting for, without the call log. */
function shortError(error: unknown): string {
  const lines = (error instanceof Error ? error.message : String(error)).split('\n');
  const waiting = lines.find((line) => /waiting for/.test(line))?.trim();
  const first = lines[0]!.replace(/^(locator|page)\.\w+: /, '');
  return waiting && !first.includes(waiting) ? `${first} (${waiting.replace(/^- /, '')})` : first;
}

function describeStep(step: JourneyStep, index: number): string {
  const what =
    step.op === 'goto'
      ? routeOf(step)
      : step.op === 'text' || step.op === 'absent'
        ? `"${textOf(step)}"`
        : step.target
          ? `"${step.target}"`
          : '';
  return `Step ${index + 1} (actor ${step.actor} ${step.op}${what ? ` ${what}` : ''})`;
}

interface JourneyResult {
  name: string;
  requirementId: string | null;
  passed: boolean;
  /** Why it failed: the step, Playwright's reason, what the API answered and what the page showed. */
  problem?: string;
  /** Refusals from the API while it passed (a save that failed quietly, say). */
  apiErrors?: string[];
}

/** MCP-FIRST-PLAN MF6.5: the input is shared with the MCP server's `test_app`. */
export const VerifyProjectInputSchema = Input;

/** Runs real browser and data checks in the isolated preview. This is the only producer of verification evidence. */
@Injectable()
@AgentTool()
export class VerifyProjectTool implements IAgentTool<z.infer<typeof Input>> {
  readonly name = 'verify_project';
  readonly kind = 'read' as const;
  readonly input = Input;
  readonly description =
    'Test the app the way visitors use it, in real preview browsers. Three test members (actors 0, 1 and 2) are already signed in, each in its own browser. Optional fixtures add up to 20 records first (e.g. a profile for actor 1, so actor 0 has someone to like); {{actors.1.id}}, {{actors.1.email}} and {{fixtures.0.id}} are replaced in fixture values and step fields. Steps: goto (target: a path like "/profile"), fill (target: the field label, placeholder or a CSS selector; value), click (target: the button or link text, or a CSS selector), select (target; value: the option), file (target: the file input, default input[type=file]; value: optional data: URL, a tiny PNG otherwise), text (value: text that must show), absent (value: text that must not show, e.g. another member\'s private data), reload, records (target: collection; count: how many records this actor can read). Every journey needs a check (text, absent or records). Keep it to 1-4 short journeys over the core flows: e.g. fill and save a profile, reload, still see it; two members like each other and match; a message reaches the other member without a reload. requirementId ties a journey to a project requirement (otherwise it counts for the whole request). A failure says which step failed, what the API answered and what the page showed: fix the app (not the test, unless the test was wrong) and run it again. Test members and their data are removed afterwards; results are tied to the current code version.';
  constructor(
    private readonly config: AppConfigService,
    private readonly db: AppDbService,
    private readonly storage: StorageService,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}
  label() {
    return 'Testing the app…';
  }
  async execute(ctx: ToolContext, input: z.infer<typeof Input>): Promise<ToolResult> {
    if (!this.config.get('core').INTERACTIVE_APPS_ENABLED)
      return {
        ok: false,
        error: { code: 'NOT_AVAILABLE', message: 'Interactive apps are disabled' },
      };
    const project = await this.projects.findOneByOrFail({ id: ctx.project.id });
    const requirements = project.intakeAnswers.intent?.requirements ?? [];
    const configFiles = await this.projects.manager.query<{ path: string; content: string }[]>(
      `SELECT path,content FROM project_files WHERE "projectId"=$1 AND path IN ('app/auth.json','app/schema.json',$2)`,
      [project.id, BACKEND_CONFIG_PATH],
    );
    const supabase = backendOf(new Map(configFiles.map((file) => [file.path, file.content])));
    const notHere = supabase ? signedOutOnly(input) : null;
    if (notHere) return { ok: false, error: { code: 'INVALID_INPUT', message: notHere } };
    const files = new Map(
      configFiles.map((file) => [file.path, JSON.parse(file.content) as unknown]),
    );
    const auth = files.has('app/auth.json')
      ? AppAuthSchema.parse(files.get('app/auth.json'))
      : undefined;
    let roles: string[];
    try {
      roles = verificationRoles(auth, input.roles);
    } catch (error) {
      return {
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: error instanceof Error ? error.message : String(error),
          hint: `Use roles from app/auth.json (${(auth?.roles ?? ['member']).join(', ')}), or leave roles out.`,
        },
      };
    }
    const gaps = input.journeys.flatMap((journey, index) =>
      journeyProblems(journey.steps).map(
        (problem) => `Journey ${index + 1}${journey.name ? ` (${journey.name})` : ''}: ${problem}.`,
      ),
    );
    if (gaps.length)
      return {
        ok: false,
        error: {
          code: 'INVALID_JOURNEYS',
          message: `Nothing ran. Fix these and call verify_project again with every journey:\n${gaps.join('\n')}`,
        },
      };

    // The test members and fixture ids exist before anything is written, so fixtures can refer to them and be
    // checked up front: a bad fixture comes back as a plain problem, not a failed browser run.
    const actors: AppUser[] = roles.map((role) => {
      const id = uuidv7();
      return { id, email: `verification-${id}@example.invalid`, role };
    });
    const ids = actors.map((actor) => actor.id);
    const keys = actors.map((actor) => tokenHash(actor.email));
    const fixtureIds = (input.fixtures ?? []).map(() => ({ id: uuidv7() }));
    const scope = { actors, fixtures: fixtureIds };
    const expand = (text: string) =>
      text.replace(/\{\{((?:actors|fixtures)\.\d+\.(?:id|email))\}\}/g, (match, ref: string) => {
        const result = expression({ $ref: ref }, scope);
        return typeof result === 'string' ? result : match;
      });
    const fixtureRows: {
      id: string;
      collection: string;
      data: Record<string, unknown>;
      stock: number | null;
      createdBy: string;
    }[] = [];
    if (input.fixtures?.length) {
      const schema = files.has('app/schema.json')
        ? AppSchemaSchema.safeParse(files.get('app/schema.json'))
        : null;
      const problems: string[] = [];
      input.fixtures.forEach((fixture, index) => {
        const collection = schema?.success
          ? schema.data.collections[fixture.collection]
          : undefined;
        if (!collection || collection.kind === 'system') {
          problems.push(
            `Fixture ${index + 1}: "${fixture.collection}" isn't a collection in app/schema.json.`,
          );
          return;
        }
        let values: unknown;
        try {
          values = expression(expandDeep(fixture.values, expand) as AppExpression, scope);
        } catch (error) {
          problems.push(
            `Fixture ${index + 1}: ${error instanceof Error ? error.message : String(error)}.`,
          );
          return;
        }
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
          problems.push(`Fixture ${index + 1}: values must be a record.`);
          return;
        }
        const checked = checkRecordInput(collection, values as Record<string, unknown>, {
          partial: false,
        });
        if (checked.problems.length) {
          problems.push(
            `Fixture ${index + 1} (${fixture.collection}): ${checked.problems.map((p) => p.message).join('; ')}.`,
          );
          return;
        }
        fixtureRows.push({
          id: fixtureIds[index]!.id,
          collection: fixture.collection,
          data: checked.values.data,
          stock: checked.values.stock ?? null,
          createdBy: ids[fixture.actor]!,
        });
      });
      if (problems.length)
        return {
          ok: false,
          error: {
            code: 'INVALID_FIXTURES',
            message: `Nothing ran. Fix these fixtures:\n${problems.join('\n')}`,
          },
        };
    }

    const umbrella = requirements.find((r) => r.id === UMBRELLA_REQUIREMENT_ID) ?? null;
    const requirementFor = (id: string | undefined): ProjectRequirement | null =>
      requirements.find((r) => r.id === id) ?? umbrella;

    const origin = new URL(previewUrlFor(this.config, project).url).origin;
    const backend = supabase ? supabaseOrigin(supabase.ref) : null;
    const browser = await chromium.launch();
    const contexts: BrowserContext[] = [];
    const results: JourneyResult[] = [];
    try {
      const expires = new Date(Date.now() + 15 * 60_000);
      for (const [index, user] of actors.entries()) {
        const token = randomBytes(32).toString('hex');
        await this.db.withDataScope(project.id, 'preview', async (s) => {
          await statePut(s, 'user', keys[index]!, user, expires);
          await statePut(
            s,
            'session',
            tokenHash(token),
            { userKey: keys[index], host: new URL(origin).host },
            expires,
          );
        });
        const context = await browser.newContext({
          viewport: index === 1 ? { width: 390, height: 844 } : { width: 1280, height: 900 },
          // BQ8.2: `reveal` blocks are there at once, so a journey never waits on a fade.
          reducedMotion: 'reduce',
        });
        await context.addCookies([
          {
            name: origin.startsWith('https:') ? '__Host-orng-app' : 'orng-app',
            value: token,
            url: origin,
            httpOnly: true,
            secure: origin.startsWith('https:'),
            sameSite: 'Lax',
          },
        ]);
        contexts.push(context);
      }
      if (fixtureRows.length)
        await this.db.withDataScope(project.id, 'preview', async (s) => {
          for (const row of fixtureRows)
            await s.records.save(s.records.create({ ...s.where, ...row, sample: false }));
        });

      const pages = await Promise.all(contexts.map((c) => c.newPage()));
      const pageErrors: string[] = [];
      // Per actor: what the API refused, and its requests still in flight (live streams aside).
      const apiErrors: string[][] = pages.map(() => []);
      const inFlight = pages.map(() => new Set<unknown>());
      pages.forEach((page, actor) => {
        page.setDefaultTimeout(7000);
        page.on('pageerror', (error) => pageErrors.push(error.message));
        page.on('request', (request) => {
          if (isApi(request.url(), backend)) inFlight[actor]!.add(request);
        });
        page.on('requestfinished', (request) => inFlight[actor]!.delete(request));
        page.on('requestfailed', (request) => inFlight[actor]!.delete(request));
        page.on('response', async (response) => {
          if (response.status() < 400 || !isApi(response.url(), backend)) return;
          const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
          const message = Array.isArray(body?.message)
            ? body.message.join('; ')
            : typeof body?.message === 'string'
              ? body.message
              : '';
          apiErrors[actor]!.push(
            `${response.request().method()} ${new URL(response.url()).pathname} → ${response.status()}${message ? ` ${message}` : ''}`,
          );
        });
      });
      // A save the click started must land before the next step reloads or checks.
      const settle = async (actor: number, ms = 6000) => {
        const page = pages[actor]!;
        await page.waitForTimeout(150);
        const until = Date.now() + ms;
        while (inFlight[actor]!.size > 0 && Date.now() < until) await page.waitForTimeout(100);
      };
      const deadline = Date.now() + 150_000;
      const verdicts = new Map<string, boolean>();
      for (const [journeyIndex, journey] of input.journeys.entries()) {
        const requirement = requirementFor(journey.requirementId);
        const name = journey.name ?? `Journey ${journeyIndex + 1}`;
        const errorsBefore = pageErrors.length;
        const apiBefore = apiErrors.map((list) => list.length);
        const newApiErrors = () =>
          apiErrors.flatMap((list, actor) =>
            list.slice(apiBefore[actor]).map((line) => `actor ${actor}: ${line}`),
          );
        let current: { step: JourneyStep; index: number } | null = null;
        try {
          for (const [index, original] of journey.steps.entries()) {
            const step: JourneyStep = {
              ...original,
              target: original.target === undefined ? undefined : expand(original.target),
              value: original.value === undefined ? undefined : expand(original.value),
            };
            current = { step, index };
            if (Date.now() > deadline) throw new Error('Testing ran out of time');
            const page = pages[step.actor]!;
            switch (step.op) {
              case 'goto':
                await page.goto(`${origin}${routeOf(step)}`, { waitUntil: 'domcontentloaded' });
                break;
              case 'fill':
                await locate(page, step.target!, 'field').fill(step.value ?? '');
                break;
              case 'select':
                await locate(page, step.target!, 'field').selectOption(step.value!);
                await settle(step.actor);
                break;
              case 'click':
                await locate(page, step.target!, 'action').click();
                await settle(step.actor);
                break;
              case 'file': {
                const field = page.locator(step.target ?? 'input[type=file]').first();
                await field.setInputFiles(
                  uploadFile(step.value, await field.getAttribute('accept')),
                );
                await settle(step.actor, 10_000);
                break;
              }
              case 'reload':
                await page.reload({ waitUntil: 'domcontentloaded' });
                break;
              case 'text':
                await page
                  .getByText(textOf(step), { exact: false })
                  .first()
                  .waitFor({ state: 'visible' });
                break;
              case 'absent':
                await settle(step.actor);
                await page.waitForTimeout(500);
                if (await page.getByText(textOf(step), { exact: false }).first().isVisible())
                  throw new Error(`"${textOf(step)}" shows, but it shouldn't`);
                break;
              case 'records': {
                await settle(step.actor);
                const collection = step.target ?? step.value!;
                const response = await page.request.post(
                  `${origin}/_api/v1/collections/${encodeURIComponent(collection)}/query`,
                  { headers: { Origin: origin, 'X-Orngpages-App': '1' }, data: { limit: 100 } },
                );
                if (!response.ok())
                  throw new Error(
                    `Reading ${collection} failed (${response.status()}): ${(await response.text()).slice(0, 200)}`,
                  );
                const body = (await response.json()) as { records: unknown[] };
                if (body.records.length !== step.count)
                  throw new Error(
                    `Expected ${step.count} ${collection} records this actor can read, got ${body.records.length}`,
                  );
                break;
              }
            }
          }
          current = null;
          if (pageErrors.length > errorsBefore)
            throw new Error(`Browser error: ${pageErrors.at(-1)}`);
          const refused = newApiErrors();
          results.push({
            name,
            requirementId: requirement?.id ?? null,
            passed: true,
            ...(refused.length ? { apiErrors: refused.slice(-4) } : {}),
          });
          if (requirement) verdicts.set(requirement.id, verdicts.get(requirement.id) ?? true);
        } catch (error) {
          const actor = current?.step.actor ?? 0;
          const page = pages[actor]!;
          const shows = await page
            .locator('body')
            .innerText({ timeout: 1000 })
            .then((text) => text.replaceAll(/\s+/g, ' ').trim().slice(0, 300))
            .catch(() => '');
          const refused = newApiErrors();
          const browserErrors = pageErrors.slice(errorsBefore);
          results.push({
            name,
            requirementId: requirement?.id ?? null,
            passed: false,
            problem: [
              `${current ? describeStep(current.step, current.index) : 'After the last step'}: ${shortError(error)}`,
              refused.length ? `The API said: ${refused.slice(-3).join(' | ')}` : '',
              browserErrors.length ? `Browser error: ${browserErrors.at(-1)}` : '',
              `Actor ${actor} was on ${new URL(page.url() === 'about:blank' ? origin : page.url()).pathname}, showing: "${shows}"`,
            ]
              .filter(Boolean)
              .join('\n'),
          });
          if (requirement) verdicts.set(requirement.id, false);
        }
      }
      const unchanged =
        (await this.projects.findOneByOrFail({ id: project.id })).codeVersionId ===
        project.codeVersionId;
      for (const [id, passed] of verdicts) {
        const requirement = requirements.find((r) => r.id === id)!;
        const key = verificationKey(project.codeVersionId, requirement);
        const evidence = input.journeys
          .filter((journey) => requirementFor(journey.requirementId)?.id === id)
          .flatMap((journey) => journey.steps)
          .filter((step) => ['text', 'absent', 'records'].includes(step.op))
          .map((step) => `${step.op}: ${step.op === 'records' ? step.target : textOf(step)}`);
        await this.db.withDataScope(project.id, 'preview', (s) =>
          passed && unchanged
            ? statePut(s, 'verification', key, {
                evidence,
                runId: ctx.runId,
                checkedAt: new Date().toISOString(),
              })
            : stateDelete(s, 'verification', key),
        );
      }
      const passed = results.filter((result) => result.passed).length;
      const allPassed = passed === results.length && unchanged;
      return {
        ok: true,
        codeVersionId: project.codeVersionId,
        verified: allPassed,
        passed: `${passed} of ${results.length} journeys passed.`,
        // The chat row: only a pass is news for the owner; a failure is fixed and tested again, and anything still
        // untested is said in the reply (a green check on "0 of 1 journeys passed" read as a pass, 2026-10-17).
        ...(allPassed
          ? { summary: `Tested the app: ${passed} ${passed === 1 ? 'check' : 'checks'} passed` }
          : {}),
        journeys: results,
        requirements: [...verdicts].map(([id, ok]) => ({ id, verified: ok && unchanged })),
        next: !unchanged
          ? 'The project changed while testing: run verify_project again.'
          : allPassed
            ? 'Everything tested works. Tell the owner in a sentence what you tested.'
            : 'Fix the app for each failed journey (the API and page text say why), then run verify_project again with the same journeys. Change a journey only when the test itself was wrong (a wrong label or text).',
      };
    } finally {
      await browser.close();
      await this.db.withDataScope(project.id, 'preview', async (s) => {
        const ownedFiles = await s.manager.query<{ key: string }[]>(
          `SELECT value->>'key' AS key FROM app_runtime_state WHERE "projectId"=$1 AND env='preview' AND kind='file' AND value->>'owner'=ANY($2::text[])`,
          [s.projectId, ids],
        );
        for (const file of ownedFiles) await this.storage.deleteObject('sites', file.key);
        await s.manager.query(
          `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env='preview' AND kind='file' AND value->>'owner'=ANY($2::text[])`,
          [s.projectId, ids],
        );
        await s.manager.query(
          `DELETE FROM app_records WHERE "projectId"=$1 AND env='preview' AND "createdBy"=ANY($2::uuid[])`,
          [s.projectId, ids],
        );
        await s.manager.query(
          `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env='preview' AND ((kind='user' AND key=ANY($2::text[])) OR (kind='session' AND value->>'userKey'=ANY($2::text[])))`,
          [s.projectId, keys],
        );
      });
    }
  }
}
