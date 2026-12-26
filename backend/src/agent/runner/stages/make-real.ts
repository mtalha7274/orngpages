import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { isLockedPath, type ProjectRight } from '@repo/shared';
import { PUBLISH_SAFETY_CODES, PUBLISH_SAFETY_MESSAGES } from '@repo/shared/publish';
import { generateText } from 'ai';
import { z } from 'zod';
import { AiBudgetService } from '../../../ai/ai-budget.service';
import { AiUsageService } from '../../../ai/ai-usage.service';
import type { HostPins } from '../../../ai/host-pins';
import { ModelFactory } from '../../../ai/model.factory';
import { usageFromStep } from '../../../ai/usage-from-step';
import { RUNTIME_REFERENCE } from '../../../code/app-reference';
import { autofix } from '../../../code/autofix';
import { CodeStoreService, type FileEdit } from '../../../code/code-store.service';
import { formatCode } from '../../../code/convert/format';
import {
  describeDecisions,
  MAKE_REAL_SUMMARY,
  makeRealFiles,
  makeRealReply,
  type MakeRealPlan,
  modelMayWrite,
  planMakeReal,
} from '../../../code/make-real';
import { type AgentRunEntity, ProjectEntity } from '../../../database/entities';
import { PlanPricing } from '../../../edition/ports';
import {
  EntitlementService,
  FREE_LIMIT_MESSAGE,
  liveLimitMessage,
} from '../../../plans/entitlement.service';
import { DeploymentsService } from '../../../publishing/deployments.service';
import type { AgentWriter, RunToolState } from '../../tools/ai-sdk-adapter';
import { writeText } from './shared';

/** The one call writes an actions file and a screen or two, whole. */
const MOVE_MAX_OUTPUT_TOKENS = 16_000;
const MOVE_TIMEOUT_MS = 180_000;
const MAX_FILE_CHARS = 60_000;

export interface MakeRealTurn {
  run: AgentRunEntity;
  project: ProjectEntity;
  state: RunToolState;
  signal: AbortSignal;
  hosts?: HostPins;
  /** The owner pressed "Set up and publish": the reply says it's going live (the runner publishes after). */
  publishing?: boolean;
  /** K3.6: straight after the first build, unasked: the reply doesn't offer an undo back to sample data. */
  auto?: boolean;
}

export type MakeRealOutcome =
  | { ok: true; text: string; modelStep: boolean; changeSetId: string; paths: string[] }
  /** `nothing`: the app has no data to set up, so there's nothing to say. */
  | { ok: false; text: string; nothing?: boolean };

/** What the owner reads when the safety check held or blocked the publish, or null for any other error. */
function safetyMessage(error: unknown): string | null {
  const response = error instanceof HttpException ? error.getResponse() : null;
  const code = (response as { code?: string } | null)?.code;
  return code === PUBLISH_SAFETY_CODES.held
    ? PUBLISH_SAFETY_MESSAGES.held
    : code === PUBLISH_SAFETY_CODES.blocked
      ? PUBLISH_SAFETY_MESSAGES.blocked
      : null;
}

/** What the model step answers with. */
const MoveReplySchema = z.object({
  files: z
    .array(z.object({ path: z.string().min(1).max(200), content: z.string().max(MAX_FILE_CHARS) }))
    .min(1)
    .max(8),
  ownerLine: z.string().max(400).optional(),
});

/** The model's JSON (fenced or bare), its files limited to the actions file and screens. Null when it isn't usable. */
export function parseMoveReply(
  text: string,
): { files: Map<string, string>; ownerLine: string | null } | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = MoveReplySchema.safeParse(raw);
  if (!parsed.success) return null;
  const files = new Map<string, string>();
  for (const file of parsed.data.files) {
    if (modelMayWrite(file.path)) files.set(file.path, file.content);
  }
  if (!files.has('app/actions.json')) return null;
  const line = parsed.data.ownerLine
    ?.replaceAll(/\s*[\u2014\u2013]\s*/g, ', ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  return { files, ownerLine: line ? (/[.!?]$/.test(line) ? line : `${line}.`) : null };
}

/** The prompt of the one model step: the live access, the checks to move, a short backend reference, the files. */
export function movePrompt(
  files: ReadonlyMap<string, string>,
  plan: Extract<MakeRealPlan, { ok: true }>,
): { system: string; prompt: string } {
  const screens = [...new Set(plan.logic.map((problem) => problem.file))];
  const actions = files.get('app/actions.json');
  const reference = RUNTIME_REFERENCE.filter((line) =>
    /app\/actions\.json|Action steps|An action's query steps|Hand rules/.test(line),
  );
  return {
    system: [
      "You move an app's checks from its screens to the platform's actions (app/actions.json), so they run on the server where every record can be read and nobody can skip them.",
      'Reply with one JSON object and nothing else: {"files":[{"path":"app/actions.json","content":"..."},{"path":"src/pages/...tsx","content":"..."}],"ownerLine":"..."}.',
      'Write each file whole. Only app/actions.json and the screens listed; never app/schema.json, app/auth.json or app/data.json (code writes them).',
      'One action per check: query steps read what the check needs, `if` or `assert` decides, then the create or update steps write. The screen calls useAction(name).run(input) in place of the check and those writes, and keeps everything else (layout, texts, state) exactly as it is. Code then lets only that action add those records.',
      '`ownerLine`: one plain sentence for a small business owner on what now always happens, like "A match now appears only when two people like each other." No technical words (action, server, rule, collection, schema), no em dashes.',
    ].join('\n'),
    prompt: [
      '## Who sees what now (set by code)',
      ...describeDecisions(plan.decisions).map((line) => `- ${line}`),
      '',
      '## Checks to move',
      ...plan.logic.map(
        (problem) =>
          `- ${problem.file} ${problem.method === 'remove' ? 'removes' : `${problem.method}s`} ${problem.collection} after checking ${problem.reads.join(', ')} (\`${problem.condition}\`). The same handler writes ${problem.writes.join(', ')}.`,
      ),
      '',
      '## Backend reference',
      ...reference.map((line) => `- ${line}`),
      '',
      '## Files',
      `### app/schema.json\n${JSON.stringify(plan.schema, null, 2)}`,
      ...(actions ? [`### app/actions.json\n${actions}`] : []),
      ...screens.map((path) => `### ${path}\n${files.get(path) ?? ''}`),
    ].join('\n'),
  };
}

/**
 * BUILDER-ENHANCEMENTS K3, "Make it real": code sets up saved data, sign-in and who sees what from the sample data
 * and the screens (`code/make-real.ts`), and saves it in ONE code save (Undo goes back to sample mode as a whole).
 * Only when a screen decides a write from rows the live rules hide (a like back, a free slot) does one model call
 * (the build lane, the run's host pins, its usage recorded) move that check into an action; then the action alone
 * adds those records. A save the gate refuses changes nothing.
 */
@Injectable()
export class RunMakeReal {
  private readonly logger = new Logger(RunMakeReal.name);

  constructor(
    private readonly code: CodeStoreService,
    private readonly models: ModelFactory,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
    private readonly deployments: DeploymentsService,
    private readonly entitlements: EntitlementService,
    private readonly pricing: PlanPricing,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  /**
   * K4's "Set up and publish": once the app is real, it goes live as the owner asked (the Publish flow already chose
   * the address and checked the plan). One line either way; the Publish button shows the rest. The message can be sent
   * without that flow, so the right to publish and the plan are checked here too, as `publish_site` does.
   * `rights`: a member's, unset for the owner.
   */
  async publish(
    run: AgentRunEntity,
    project: ProjectEntity,
    writer: AgentWriter,
    rights: ReadonlySet<ProjectRight> | undefined,
  ): Promise<void> {
    if (rights && !rights.has('publish')) {
      writeText(
        writer,
        "It isn't published: only the owner can publish it, or allow you to. Ask them; the app is set up and ready.",
      );
      return;
    }
    try {
      const fresh = await this.projects.findOneOrFail({ where: { id: project.id } });
      const entitlement = await this.entitlements.canPublish(fresh.userId, fresh);
      if (!entitlement.allowed) {
        const overLimit = entitlement.liveLimit !== undefined;
        writeText(
          writer,
          overLimit ? liveLimitMessage(entitlement.liveLimit!) : FREE_LIMIT_MESSAGE,
        );
        const paywall = overLimit ? null : this.pricing.paywall();
        if (paywall) {
          writer.write({
            type: 'data-card',
            id: `card-publish-${run.id}`,
            data: { kind: 'payment_required', ...paywall },
          });
        }
        return;
      }
      await this.deployments.create(fresh, 'OWNER', run.actorUserId);
      writeText(writer, "It's going live now; the Publish button shows when it's done.");
    } catch (error) {
      const safety = safetyMessage(error);
      if (safety) {
        writeText(writer, safety);
        return;
      }
      this.logger.warn(
        `agent.make_real.publish_failed runId=${run.id} ${String(error).slice(0, 200)}`,
      );
      writeText(
        writer,
        "It isn't published yet. Open Publish and press it once more; your app is set up and ready.",
      );
    }
  }

  async run(turn: MakeRealTurn): Promise<MakeRealOutcome> {
    const { project, run } = turn;
    const files = await this.code.readFiles(project.id);
    const plan = planMakeReal(files);
    if (!plan.ok) {
      return { ok: false, text: plan.reason, nothing: plan.nothing };
    }
    let moved = new Map<string, string>();
    let movedLine: string | null = null;
    if (plan.logic.length > 0) {
      const reply = await this.moveLogic(turn, files, plan);
      if (!reply) {
        return {
          ok: false,
          text: "I couldn't finish setting up accounts and saved data this time, so nothing changed and your app still runs on sample data. Ask me again and I'll try once more.",
        };
      }
      moved = reply.files;
      movedLine = reply.ownerLine;
    }
    const write = makeRealFiles(files, plan, moved);
    if ('error' in write) {
      this.logger.warn(`agent.make_real.schema_failed runId=${run.id} ${write.error}`);
      return {
        ok: false,
        text: "I couldn't set up saved data for this app yet, so nothing changed and it still runs on sample data. Tell me what people should be able to see and I'll set it up.",
      };
    }
    const locks = project.codeLockedPaths ?? [];
    const locked = [...write.files.keys()].find((path) => isLockedPath(path, locks));
    if (locked) {
      return {
        ok: false,
        text: `I can't set up accounts and saved data while ${locked} is locked. Unlock it in the Code view and ask me again.`,
      };
    }
    // The model's files get the same fixes and formatting a model write gets; code's own files are already tidy.
    const tree = new Map(files);
    for (const [path, content] of write.files) tree.set(path, content);
    const modelPaths = [...moved.keys()].filter((path) => write.files.has(path));
    if (modelPaths.length > 0) {
      autofix(tree, modelPaths, (path) => isLockedPath(path, locks));
      for (const path of modelPaths) {
        // eslint-disable-next-line no-await-in-loop -- a handful of files
        tree.set(path, await formatCode(tree.get(path)!, path));
      }
    }
    const edits: FileEdit[] = [...write.files.keys()].map((path) => ({
      kind: 'write',
      path,
      content: tree.get(path)!,
    }));
    const saved = await this.code.applyEdits(project.id, project.userId, edits, {
      source: 'MIGRATION',
      summary: MAKE_REAL_SUMMARY,
      runId: run.id,
    });
    if (!saved.ok) {
      this.logger.warn(
        `agent.make_real.refused runId=${run.id} ${saved.code} ${saved.message.slice(0, 300)}`,
      );
      return {
        ok: false,
        text: "I couldn't finish setting up accounts and saved data this time, so nothing changed and your app still runs on sample data. Ask me again and I'll try once more.",
      };
    }
    this.logger.log(
      `agent.make_real.saved runId=${run.id} projectId=${project.id} modelStep=${plan.logic.length > 0} ${describeDecisions(plan.decisions).join('; ').slice(0, 600)}`,
    );
    return {
      ok: true,
      text: makeRealReply(plan, { movedLine, publishing: turn.publishing, auto: turn.auto }),
      modelStep: plan.logic.length > 0,
      changeSetId: saved.versionId,
      paths: [...write.files.keys()],
    };
  }

  /** The one model call. Null on any failure (nothing is saved then). */
  private async moveLogic(
    turn: MakeRealTurn,
    files: ReadonlyMap<string, string>,
    plan: Extract<MakeRealPlan, { ok: true }>,
  ): Promise<{ files: Map<string, string>; ownerLine: string | null } | null> {
    const started = Date.now();
    const resolved = this.models.create('build', { hosts: turn.hosts });
    const { system, prompt } = movePrompt(files, plan);
    try {
      const result = await generateText({
        model: resolved.model,
        system,
        prompt,
        maxOutputTokens: MOVE_MAX_OUTPUT_TOKENS,
        providerOptions: resolved.providerOptions,
        temperature: resolved.temperature,
        topP: resolved.topP,
        maxRetries: 1,
        abortSignal: AbortSignal.any([turn.signal, AbortSignal.timeout(MOVE_TIMEOUT_MS)]),
      });
      const usage = usageFromStep(result, resolved.modelId);
      turn.state.costUsd += usage.costUsd;
      const billed = (
        result.providerMetadata?.openrouter as { usage?: { cost?: unknown } } | undefined
      )?.usage?.cost;
      await Promise.all([
        this.usage.record({
          userId: turn.run.userId,
          projectId: turn.run.projectId,
          runId: turn.run.id,
          purpose: 'build',
          model: resolved.modelId,
          usage,
          call: {
            lane: 'make-real',
            ms: Date.now() - started,
            ttftMs: null,
            host: null,
            billedUsd: typeof billed === 'number' ? billed : null,
          },
        }),
        usage.costUsd > 0
          ? this.budget.addSpend(turn.run.userId, usage.costUsd)
          : Promise.resolve(),
      ]);
      const reply = parseMoveReply(result.text);
      this.logger.log(
        `agent.make_real.move runId=${turn.run.id} model=${resolved.modelId} files=${reply ? [...reply.files.keys()].join(',') : 'none'} costUsd=${usage.costUsd.toFixed(6)}`,
      );
      return reply;
    } catch (error) {
      this.logger.warn(
        `agent.make_real.move_failed runId=${turn.run.id} ${String(error).slice(0, 200)}`,
      );
      return null;
    }
  }
}
