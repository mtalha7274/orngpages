import type { AgentTool, ToolResult } from '../../../chat/tools/agent-tool.interface';
import type { PendingApproval } from '../../../database/entities';
import { executeAgentTool, type ToolRunEnv } from '../../tools/ai-sdk-adapter';

/** How it went, for the owner: the tools' own errors are written for the model where they say what to do next. */
function outcomeText(result: ToolResult): string {
  if (!result.ok) {
    return result.error.code === 'NOT_ALLOWED'
      ? 'Only the owner can do that, or someone they allow to. Nothing changed.'
      : result.error.message;
  }
  if (result.status === 'IN_PROGRESS') {
    return "It's going live now; the Publish button shows when it's done.";
  }
  const said = result.summary ?? result.message;
  return typeof said === 'string' && said.trim()
    ? said.trim().replace(/([^.!?])$/, '$1.')
    : 'Done.';
}

/**
 * The owner's answer on a confirmation card when there are no credits for a model to carry on: what they approved
 * needs no model, so it's done all the same, and code says how it went. Null when the run answers no card.
 */
export async function answerCard(
  pending: PendingApproval | null,
  tools: readonly AgentTool[],
  env: ToolRunEnv,
): Promise<{ approved: boolean; text: string } | null> {
  if (!pending || pending.approved === undefined) {
    return null;
  }
  const tool = tools.find((candidate) => candidate.name === pending.toolName);
  if (!pending.approved || !tool) {
    return { approved: false, text: "Okay, I won't do that. Nothing changed." };
  }
  env.preApproved.add(pending.toolCallId);
  const result = await executeAgentTool(tool, pending.input, pending.toolCallId, env);
  return { approved: true, text: outcomeText(result) };
}
