import { BACKEND_CONNECTED_OPTION } from '@repo/shared/agent';
import type { ProjectRequirement } from '@repo/shared/app';
import { Injectable, Logger } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { SupabaseBackendService } from '../../../integrations/supabase/supabase-backend.service';
import type { AgentTool } from '../../../chat/tools/agent-tool.interface';
import { type AgentWriter, executeAgentTool, type ToolRunEnv } from '../../tools/ai-sdk-adapter';
import { backendFor, nearTimeZone } from '../backend-needs';
import { writeText } from './shared';

/** The owner said no to what Supabase bills (`BACKEND_COST_NO`): answered by code. */
export const COST_DECLINED_TEXT =
  'Okay, I didn’t make it, and nothing was changed. To go on without the parts that need it, say “Build the rest now”. When you’d like it after all, say “Connect Supabase”.';

/** What the build is told: whose Supabase it is, and the request that waited for it. */
export function supabaseNote(resumed: string | null): string {
  return `(This project's backend is its owner's own Supabase, connected and ready. src/lib/database.types.ts has its tables as they are now; get_backend says who may see what.${
    resumed
      ? ` The owner's request, which waited for it: "${resumed.slice(0, 4_000)}". Do it now.`
      : ''
  })`;
}

/**
 * EXTERNAL-BACKEND-PLAN EB9.4: before anything is planned or built, a project that needs its owner's Supabase gets it,
 * by code: the model spends nothing on asking, waiting or guessing the region. Ends the turn when the owner has a part
 * to do; their part starts the work again (EB9.3).
 */
@Injectable()
export class RunBackend {
  private readonly logger = new Logger(RunBackend.name);

  constructor(private readonly supabase: SupabaseBackendService) {}

  /** True once it's ready. False: the reply is written and the turn is over. */
  async prepare({
    runId,
    env,
    writer,
    tools,
    needs,
  }: {
    runId: string;
    env: ToolRunEnv;
    writer: AgentWriter;
    tools: readonly AgentTool[];
    /** What this turn needs it for (empty: the owner asked for it by name). */
    needs: readonly ProjectRequirement[];
  }): Promise<boolean> {
    const { project, clientTimezone, actorUserId } = env.context;
    const row = await this.supabase.find(project.id);
    // Paused or approved no longer: get_backend says so, and pages can still change.
    if (row && !['starting', 'gone', 'failed'].includes(row.status)) return true;
    const what = backendFor(needs);
    const lives = what
      ? `Your app needs ${what}. That lives in your own Supabase account, so it’s yours.`
      : 'Your app’s data and sign-in will live in your own Supabase account.';
    if (!row && !(await this.supabase.approval(project.userId))) {
      const owner = !actorUserId || actorUserId === project.userId;
      writeText(
        writer,
        `${lives} ${
          owner
            ? 'Connect it once, and I’ll build everything right after.'
            : 'The project’s owner connects it once. Tell me to carry on when they have.'
        }${what ? ' To go on without that, say “Build the rest now”.' : ''}`,
      );
    }
    const tool = tools.find((candidate) => candidate.name === 'create_backend')!;
    const result = await executeAgentTool(
      tool,
      { near: nearTimeZone(clientTimezone) },
      `create_backend_${uuidv7()}`,
      env,
    );
    const status = result.ok ? result.status : result.error.code;
    this.logger.log(`agent.backend runId=${runId} status=${String(status)}`);
    if (status === 'ready') return true;
    if (env.context.signal?.aborted) return false;
    // The card under the text asks.
    if (status === 'needs-approval' || status === 'FORBIDDEN_RIGHT') return false;
    if (status === 'needs-agreement') {
      writeText(writer, lives);
      return false;
    }
    env.state.presentedOptions = true;
    if (!result.ok) {
      writeText(
        writer,
        result.error.code === 'BAD_INPUT' || result.error.code === 'NOT_ALLOWED'
          ? `I can’t set up Supabase here. ${result.error.message}`
          : 'Supabase didn’t answer just now, so I haven’t started. Nothing was changed. Say “Connect Supabase” to try again.',
      );
      return false;
    }
    writeText(
      writer,
      'Supabase is still getting your project ready. It takes a few minutes sometimes, and nothing is lost: carry on in a moment.',
    );
    writer.write({
      type: 'data-options',
      id: `options-backend-${runId}`,
      data: {
        question: 'Ready to go on?',
        options: [{ id: BACKEND_CONNECTED_OPTION, label: 'Carry on', recommended: true }],
        allowFreeText: true,
        multiSelect: false,
        answeredOptionId: null,
        answeredOptionIds: [],
        planner: false,
      },
    });
    return false;
  }
}
