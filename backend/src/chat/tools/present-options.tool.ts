import { PresentOptionsInputSchema, type PresentOptionsInput } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';

/** B9.3.7 / B9.1.4: the vague-feedback protocol's required tool. Ends the turn — the AI waits for the owner
 * to pick one rather than guessing and making a change herself. */
@Injectable()
@AgentTool()
export class PresentOptionsTool implements IAgentTool<PresentOptionsInput> {
  readonly name = 'present_options';
  readonly description =
    "Show the owner alternatives to pick from: at most 5, or up to 7 with multiSelect when several answers can apply at once. Only when they explicitly ask to see options, to ask which past change to undo, or for a new site's questions. Never use it instead of making a change: for open-ended requests, decide yourself and make the change. To ask for facts (phone, hours, prices), use request_details instead.";
  readonly input = PresentOptionsInputSchema;
  readonly kind = 'ui';
  readonly endsTurn = true;

  label(): string {
    return 'Asking a quick question…';
  }

  execute(_ctx: ToolContext, input: PresentOptionsInput): Promise<ToolResult> {
    return Promise.resolve({
      ok: true,
      question: input.question,
      options: input.options,
      allowFreeText: input.allowFreeText,
      multiSelect: input.multiSelect,
    });
  }
}
