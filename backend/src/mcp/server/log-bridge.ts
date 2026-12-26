import { type ActivityStep, type ChangeFacts, FILE_TOOLS, type OwnerHint } from '@repo/shared/mcp';
import { Injectable, Logger } from '@nestjs/common';
import { CodeStoreService } from '../../code/code-store.service';
import { changeFacts } from '../../project-log/change-facts';
import { activityStep, LOGGED_READS } from '../../project-log/log-format';
import {
  type LogProject,
  type LogSigner,
  ProjectLogService,
} from '../../project-log/project-log.service';
import type { McpAuth } from '../oauth/oauth.service';
import { ChangePictures } from './change-pictures';
import type { McpCallContext, McpToolDef } from './tool-kit';

/** What `runTool` asks after each call on a project (MF4 5.4, 5.5). */
export interface McpLogHook {
  afterCall(
    def: McpToolDef,
    auth: McpAuth,
    project: LogProject,
    output: unknown,
    ok: boolean,
  ): Promise<OwnerHint | null>;
}

/**
 * The connection writing, for the log. TEAMS-PLAN TM1.2: on a project someone shared with the account, its entries
 * carry the person (`actorUserId`), so the owner's timeline names them.
 */
export function mcpWriter(
  auth: Pick<McpAuth, 'grantId' | 'clientName' | 'userId'>,
  ownerId: string,
) {
  return {
    grantId: auth.grantId,
    clientName: auth.clientName,
    actorUserId: auth.userId === ownerId ? null : auth.userId,
  };
}

/** EB9.1: what the owner's screens call our own chat where they name the AI that asked ("AI chat asked"). */
export const CHAT_SIGNER_NAME = 'AI chat';

/** Who a call's changes are from: the connection's app, or our own chat with its run (EB9.1). */
export function callSigner(ctx: Pick<McpCallContext, 'auth' | 'chat'>, ownerId: string): LogSigner {
  const writer = mcpWriter(ctx.auth, ownerId);
  return ctx.chat ? { ...writer, grantId: null, agentRunId: ctx.chat.runId } : writer;
}

/** The tools that write the log themselves: not logged again as activity. */
function writesLog(def: McpToolDef): boolean {
  return def.effects.length > 0 && def.effects.every((effect) => effect === 'log');
}

/** How many files a read returned (`read_files`), folded into the next activity line. */
function filesRead(def: McpToolDef, output: unknown): number {
  if (def.name !== 'read_files' || !output || typeof output !== 'object') return 0;
  const files = (output as { files?: unknown }).files;
  return Array.isArray(files) ? files.length : 0;
}

/**
 * MCP-FIRST-PLAN MF4: after every call on a project, the log gets what the call did (writes, publishes, checks; reads
 * counted), and the result gets the owner's hint (their unread messages and answers, a note due, a reminder to report). It never fails
 * the call: the change is already saved.
 */
@Injectable()
export class McpLogBridge implements McpLogHook {
  private readonly logger = new Logger(McpLogBridge.name);

  constructor(
    private readonly log: ProjectLogService,
    private readonly code: CodeStoreService,
    private readonly pictures: ChangePictures,
  ) {}

  /** MF11.6: what a saved change touched, for the card's words. Never fails the call: no facts, no words. */
  private async facts(projectId: string, step: ActivityStep): Promise<ChangeFacts | undefined> {
    if (!step.versionId || !FILE_TOOLS.has(step.tool)) return undefined;
    try {
      const [version, files] = await Promise.all([
        this.code.getVersion(projectId, step.versionId),
        this.code.readFiles(projectId),
      ]);
      if (!version) return undefined;
      const facts = changeFacts(version.files, files);
      return version.affectedSectionIds.length > 0
        ? { ...facts, sections: version.affectedSectionIds }
        : facts;
    } catch (error) {
      this.logger.warn(
        `mcp.change_facts_failed project=${projectId} ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
  }

  async afterCall(
    def: McpToolDef,
    auth: McpAuth,
    project: LogProject,
    output: unknown,
    ok: boolean,
  ): Promise<OwnerHint | null> {
    const projectId = project.id;
    try {
      const writer = mcpWriter(auth, project.userId);
      const recorded =
        ok && ((def.effects.length > 0 && !writesLog(def)) || LOGGED_READS.has(def.name));
      // MF4.9: the owner sees it working. A message is no work: post_message marks the start and end itself. A call
      // that writes an activity line refreshes the log with it, so it needn't tell the screens twice.
      if (def.name !== 'post_message') {
        await this.log.working(project, writer, def.name, { announce: !recorded });
      }
      if (ok) {
        if (recorded) {
          const step = activityStep(def.name, def.title, output, new Date());
          const changes = await this.facts(projectId, step);
          await this.log.recordActivity(project, writer, changes ? { ...step, changes } : step);
          // MF11.7: the card's picture, once this stretch of saves is over.
          if (step.versionId && FILE_TOOLS.has(step.tool)) {
            await this.pictures.after({ projectId, userId: project.userId, grantId: auth.grantId });
          }
        } else {
          await this.log.countReads(projectId, auth.grantId, filesRead(def, output));
        }
      }
      // MF4.15: a check with changes it hasn't reported: if that's the end, it should say so.
      return await this.log.hint(projectId, writer, { finishing: ok && def.name === 'run_check' });
    } catch (error) {
      this.logger.warn(
        `mcp.log_hook_failed tool=${def.name} ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
