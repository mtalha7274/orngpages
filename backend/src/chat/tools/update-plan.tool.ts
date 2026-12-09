import { UpdatePlanInputSchema, type UpdatePlanInput } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';

/** A4.5: the live checklist for bigger requests (FOLLOW-THROUGH-PLAN T2.1: also the router's list of what the owner
 * asked for). Each call replaces the whole list; the agent runner turns
 * the input into the message's single `data-plan` part so the checklist updates in place. */
@Injectable()
@AgentTool()
export class UpdatePlanTool implements IAgentTool<UpdatePlanInput> {
  readonly name = 'update_plan';
  readonly description =
    "Show or update a short checklist of the steps you're taking, in the owner's own words: for a request with 2 or more separate changes, or when the notes give you the owner's list. Keep the given items and ids, and tick each one in the same step as the change that does it. Send the full list each time with each item's current status.";
  readonly input = UpdatePlanInputSchema;
  readonly kind = 'ui';

  label(): string {
    return 'Planning the steps…';
  }

  execute(_ctx: ToolContext, input: UpdatePlanInput): Promise<ToolResult> {
    const done = input.items.filter((item) => item.status === 'done').length;
    // AI-COST-PLAN Q1.3: the result says what to do next; "0 of 5 done" alone invited the model to re-send it.
    return Promise.resolve({
      ok: true,
      summary: `Plan shown to the owner (${done} of ${input.items.length} done).`,
      next:
        done === input.items.length
          ? 'Everything is done: reply to the owner.'
          : "Now make the next change with the tools. Only call update_plan again when an item's status changes.",
    });
  }
}
