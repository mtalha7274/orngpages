import { MAX_FILE_BYTES } from '@repo/shared';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';
import { z } from 'zod';
import { EntitlementService } from '../../plans/entitlement.service';
import { CodeSaveLimiter } from '../../code/code-save-limiter';
import { FeatureIntentService } from '../../apps/feature-intent.service';
import { StoreContractService } from '../../apps/store/store-contract';
import { CodeStoreService, contentSha, type FileEdit } from '../../code/code-store.service';
import { isLockedPath } from '@repo/shared';
import { APP_DATA_PATH } from '@repo/shared/app';
import { lockedMessage } from '../../code/code-locks';
import { checkSite, detachComponent } from '../../code/tools/code.tools';
import { assertSaveAllowed } from './free-limits';
import { McpRateLimiter } from '../mcp-rate-limiter';
import { toMcpChange } from './changes';
import { AppConfigService } from '../../config/app-config.service';
import { previewUrlFor } from '../../preview/preview-token';
import { AgentRunEntity, type ProjectEntity } from '../../database/entities';
import { McpLeaseService } from '../mcp-lease.service';
import { McpToolError } from './mcp-error';
import { mcpPathRefusal } from './paths';
import { McpProjectAccess } from './project-access';
import { PathSchema, ProjectIdSchema } from './read.tools';
import { defineTool, type McpCallContext, type McpToolDef } from './tool-kit';

const MAX_CHANGES = 50;

const ExpectedSha = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .nullable()
  .describe(
    "The file's sha from list_files or read_files; null to create a file that must not exist yet.",
  );
const Summary = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe('What changed, in plain words for the owner\'s history ("Added an FAQ section").');
const Content = z.string().max(MAX_FILE_BYTES);

const SaveOutput = z.object({
  versionId: z.string(),
  paths: z.array(z.string()),
  /** The new sha of each file the change wrote (deleted files are left out). */
  shas: z.record(z.string(), z.string()),
  /** MC11.2: what the check finds in the saved site that doesn't stop a save (empty pages, made-up copy, …). */
  warnings: z.array(z.string()),
  /** MC11.2: a private link to the saved site as it is now. */
  previewUrl: z.string(),
});

const ChangeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('write'),
    path: PathSchema,
    content: Content,
    expectedSha: ExpectedSha,
  }),
  z.object({
    kind: z.literal('edit'),
    path: PathSchema,
    oldText: z.string().min(1),
    newText: z.string(),
    replaceAll: z.boolean().optional(),
    expectedSha: ExpectedSha.unwrap(),
  }),
  z.object({
    kind: z.literal('rename'),
    from: PathSchema,
    to: PathSchema,
    expectedSha: ExpectedSha.unwrap(),
  }),
]);
/** `delete_file` only (MC11.2): deleting is the one change `apply_changes` doesn't make. */
/** A saved change to the site's own code (`src/`), the kind that makes a first build: not a delete. */
function writesSiteCode(edit: { kind: string; path?: string; to?: string }): boolean {
  const path = edit.kind === 'rename' ? edit.to : edit.path;
  return edit.kind !== 'delete' && Boolean(path?.startsWith('src/'));
}

type Change = z.infer<typeof ChangeSchema> | { kind: 'delete'; path: string; expectedSha: string };

function fileName(path: string): string {
  return path.split('/').pop() ?? path;
}

/** MCP-SERVER-PLAN 5: the write tools (`projects:write`). Same code store, build gate and history as the editor. */
@Injectable()
export class McpWriteTools {
  constructor(
    private readonly access: McpProjectAccess,
    private readonly code: CodeStoreService,
    private readonly entitlements: EntitlementService,
    private readonly saves: CodeSaveLimiter,
    private readonly lease: McpLeaseService,
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly intent: FeatureIntentService,
    private readonly storeContract: StoreContractService,
    private readonly config: AppConfigService,
    private readonly limiter: McpRateLimiter,
  ) {}

  defs(): McpToolDef[] {
    return [
      this.writeFile(),
      this.editFile(),
      this.deleteFile(),
      this.applyChanges(),
      this.undo(),
    ] as McpToolDef[];
  }

  /**
   * Every write's preconditions: the hourly and per-minute save limits, our builder not running, and this app's lease.
   * MF8.1: every plan, Free included, builds through its own AI (MF0.2); the Code view's own check stays (MF0.10).
   */
  private async prepareWrite(ctx: McpCallContext, project: ProjectEntity): Promise<void> {
    await assertSaveAllowed(
      this.limiter,
      project.userId,
      await this.entitlements.currentPlan(project.userId),
    );
    const refusal = await this.saves.saveRefusal(project.id, project.userId);
    if (refusal) {
      throw new McpToolError(
        'RATE_LIMITED',
        'That was a lot of saves in a minute. Wait a moment, then try again.',
      );
    }
    await this.assertNoAgentRun(project);
    await this.lease.acquire(project.id, ctx.auth.grantId, ctx.auth.clientName, project.userId);
  }

  /**
   * One change, saved through `CodeStoreService.applyEdits` as source `EXTERNAL`: the plan, the save limit, our agent,
   * the lease, the paths, each file's sha, then the full build gate. Nothing is saved unless all of it passes.
   */
  private async save(
    ctx: McpCallContext,
    projectId: string,
    changes: Change[],
    summary: string | undefined,
  ): Promise<z.infer<typeof SaveOutput>> {
    const project = await this.access.resolve(ctx, projectId);
    const expect: Record<string, string | null> = {};
    const edits: FileEdit[] = [];
    // MC11.3: deleting a component takes its import and tags off the files that use it, as our builder's delete does.
    const deletes = changes.filter((change) => change.kind === 'delete');
    const before = deletes.length > 0 ? await this.code.readFiles(project.id) : null;
    for (const change of changes) {
      const paths = change.kind === 'rename' ? [change.from, change.to] : [change.path];
      for (const path of paths) {
        const refusal = mcpPathRefusal(path);
        if (refusal) throw new McpToolError('BAD_INPUT', `${path}: ${refusal}`);
      }
      const sourcePath = change.kind === 'rename' ? change.from : change.path;
      if (sourcePath in expect && expect[sourcePath] !== change.expectedSha) {
        throw new McpToolError(
          'BAD_INPUT',
          `Two changes to ${sourcePath} expect different versions of it.`,
        );
      }
      // Only the version the app read is checked; later changes in the batch build on the earlier ones.
      if (!(sourcePath in expect)) expect[sourcePath] = change.expectedSha;
      if (change.kind === 'rename' && !(change.to in expect)) expect[change.to] = null;
      edits.push(
        change.kind === 'write'
          ? { kind: 'write', path: change.path, content: change.content }
          : change.kind === 'edit'
            ? {
                kind: 'replace',
                path: change.path,
                old: change.oldText,
                new: change.newText,
                replaceAll: change.replaceAll,
              }
            : change.kind === 'delete'
              ? { kind: 'delete', path: change.path }
              : { kind: 'rename', from: change.from, to: change.to },
      );
    }
    if (before) {
      for (const change of deletes) {
        // oxlint-disable-next-line no-await-in-loop -- one delete per call (delete_file)
        edits.unshift(...(await detachComponent(new Map(before), change.path)));
      }
    }
    await this.prepareWrite(ctx, project);
    const result = await this.code.applyEdits(project.id, project.userId, edits, {
      source: 'EXTERNAL',
      userId: ctx.auth.userId,
      summary:
        summary ??
        `Edited ${[...new Set(edits.map((e) => fileName(e.kind === 'rename' ? e.to : e.path)))].join(', ')}`,
      expect,
      external: { clientName: ctx.auth.clientName },
      // Checked again with the project row locked, so a run that started meanwhile can't interleave.
      beforePersist: (manager) => this.assertNoAgentRun(project, manager),
    });
    if (!result.ok) {
      throw new McpToolError(
        result.code,
        result.message,
        result.hint,
        result.diagnostics.length > 0 ? { diagnostics: result.diagnostics } : undefined,
      );
    }
    // O30, as for the owner's own Code view saves: a site the connected AI wrote is a finished first build, so the
    // preview shows it at once and our builder edits it instead of starting over on the owner's first message
    // (MC11.6). Any page, section or component it saved counts (2026-12-08: ChatGPT built pages, not sections, and the
    // preview waited on the canvas for a build that never came).
    if (!project.firstBuildCompletedAt && edits.some(writesSiteCode)) {
      await this.code.markFirstBuildDone(project.id);
    }
    const files = await this.code.readFiles(project.id);
    const shas = Object.fromEntries(
      result.paths.flatMap((path) => {
        const content = files.get(path);
        return content === undefined ? [] : [[path, contentSha(content)]];
      }),
    );
    // MC11.2: the check's non-blocking problems, as the owner would see them before publishing. No model is called.
    const checked = await checkSite(
      { store: this.code, intent: this.intent, storeContract: this.storeContract },
      project,
    );
    return {
      versionId: result.versionId,
      paths: result.paths,
      shas,
      warnings: [
        ...(result.warnings ?? []).map(
          (w) => `${w.file ?? '-'}:${w.line ?? 0}: ${w.message} (runs, but may show wrong)`,
        ),
        ...checked.problems,
        ...(typeof checked.warning === 'string' ? [checked.warning] : []),
      ],
      previewUrl: previewUrlFor(this.config, project.id).url,
    };
  }

  private async assertNoAgentRun(project: ProjectEntity, manager?: EntityManager): Promise<void> {
    const runs = manager ? manager.getRepository(AgentRunEntity) : this.runs;
    if ((await runs.count({ where: { projectId: project.id, status: 'RUNNING' } })) > 0) {
      throw new McpToolError(
        'PROJECT_BUSY',
        'The builder is working on this project right now.',
        'Try again when it is done (a minute or two).',
      );
    }
  }

  private writeFile() {
    return defineTool({
      name: 'write_file',
      title: 'Write a file',
      description:
        'Create a file, or replace a whole file with new content. Saved only if the site still builds; the owner can undo it.',
      scope: 'projects:write',
      right: 'code',
      effects: ['code'],
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z.object({
        projectId: ProjectIdSchema,
        path: PathSchema,
        content: Content,
        expectedSha: ExpectedSha,
        summary: Summary,
      }),
      output: SaveOutput,
      run: (ctx, input) =>
        this.save(
          ctx,
          input.projectId,
          [
            {
              kind: 'write',
              path: input.path,
              content: input.content,
              expectedSha: input.expectedSha,
            },
          ],
          input.summary,
        ),
    });
  }

  private editFile() {
    return defineTool({
      name: 'edit_file',
      title: 'Edit a file',
      description:
        'Replace exact text in one file. Saved only if the site still builds; the owner can undo it.',
      scope: 'projects:write',
      right: 'code',
      effects: ['code'],
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      input: z.object({
        projectId: ProjectIdSchema,
        path: PathSchema,
        oldText: z.string().min(1),
        newText: z.string(),
        replaceAll: z.boolean().optional(),
        expectedSha: ExpectedSha.unwrap(),
        summary: Summary,
      }),
      output: SaveOutput,
      run: (ctx, input) =>
        this.save(
          ctx,
          input.projectId,
          [
            {
              kind: 'edit',
              path: input.path,
              oldText: input.oldText,
              newText: input.newText,
              replaceAll: input.replaceAll,
              expectedSha: input.expectedSha,
            },
          ],
          input.summary,
        ),
    });
  }

  private deleteFile() {
    return defineTool({
      name: 'delete_file',
      title: 'Delete a file',
      description:
        'Delete a file. Deleting a section also takes it off every page that uses it, so the site still builds.',
      scope: 'projects:write',
      right: 'code',
      effects: ['code'],
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z.object({
        projectId: ProjectIdSchema,
        path: PathSchema,
        expectedSha: ExpectedSha.unwrap(),
        summary: Summary,
      }),
      output: SaveOutput,
      run: (ctx, input) =>
        this.save(
          ctx,
          input.projectId,
          [{ kind: 'delete', path: input.path, expectedSha: input.expectedSha }],
          input.summary,
        ),
    });
  }

  private applyChanges() {
    return defineTool({
      name: 'apply_changes',
      title: 'Apply several changes',
      description:
        "Writes, edits and renames across several files, saved together as one change, for changes that only build together, like a new page and site.json. It doesn't delete files.",
      scope: 'projects:write',
      right: 'code',
      effects: ['code'],
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      input: z.object({
        projectId: ProjectIdSchema,
        changes: z.array(ChangeSchema).min(1).max(MAX_CHANGES),
        summary: Summary.unwrap(),
      }),
      output: SaveOutput,
      run: (ctx, input) => this.save(ctx, input.projectId, input.changes, input.summary),
    });
  }

  private undo() {
    return defineTool({
      name: 'undo',
      title: 'Undo a change',
      description:
        "Undo a saved change: the project's latest one, or the one with the given versionId from its recent changes, whoever made it (the owner, the builder or an app).",
      scope: 'projects:write',
      right: 'code',
      effects: ['code'],
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z.object({
        projectId: ProjectIdSchema,
        versionId: z
          .uuid()
          .optional()
          .describe('A change from get_project or a save; the latest change when left out.'),
      }),
      output: z.object({
        versionId: z.string(),
        reverted: z.object({
          versionId: z.string(),
          summary: z.string(),
          by: z.string(),
          at: z.string(),
          files: z.array(z.string()),
          undone: z.boolean(),
        }),
        previewUrl: z.string(),
      }),
      run: async (ctx, input) => {
        const project = await this.access.resolve(ctx, input.projectId);
        const target = input.versionId
          ? await this.code.getVersion(project.id, input.versionId)
          : // The latest change still in place: not an undo itself, not one already undone, not the starting point.
            ((await this.code.listVersions(project.id, 50)).find(
              (version) =>
                version.source !== 'REVERT' && !version.revertedAt && version.parentVersionId,
            ) ?? null);
        if (!target) {
          throw new McpToolError(
            'NOT_FOUND',
            input.versionId
              ? 'No change with that id on this project.'
              : 'There is no change to undo.',
            "get_project lists the project's recent changes.",
          );
        }
        if (!target.parentVersionId) {
          throw new McpToolError(
            'EDIT_FAILED',
            "That's the project's starting point; it can't be undone.",
          );
        }
        const files = target.files.map((change) => change.path);
        // MC0.4: the owner's locks hold for undo too (a revert isn't held to them on its own).
        const locked = files.find((path) => isLockedPath(path, project.codeLockedPaths ?? []));
        if (locked) {
          throw new McpToolError('EDIT_FAILED', ...lockedMessage(locked));
        }
        // MC11.11: whether the app runs on sample or real data stays the platform's, through undo too.
        if (files.includes(APP_DATA_PATH)) {
          throw new McpToolError(
            'EDIT_FAILED',
            `That change set ${APP_DATA_PATH}, which only the platform changes, so it can't be undone from here.`,
            'Tell the owner; they can undo it in the editor.',
          );
        }
        await this.prepareWrite(ctx, project);
        const result = await this.code.revert(project.id, project.userId, target.id);
        if (!result.ok) {
          throw new McpToolError(result.code, result.message, result.hint);
        }
        const reverted = await this.code.getVersion(project.id, target.id);
        return {
          versionId: result.versionId,
          reverted: toMcpChange(reverted ?? target),
          previewUrl: previewUrlFor(this.config, project.id).url,
        };
      },
    });
  }
}
