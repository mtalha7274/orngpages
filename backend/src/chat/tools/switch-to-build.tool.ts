import { SwitchToBuildInputSchema, type SwitchToBuildInput } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';

/**
 * AI-COST-PLAN Q2: the quick and ask lanes have a small tool set. When a request turns out to need design work
 * (a redesign, a new page or section, several sections) the model calls this, and the runner restarts the turn in
 * the build lane with the stronger model and every editing tool.
 */
@Injectable()
@AgentTool()
export class SwitchToBuildTool implements IAgentTool<SwitchToBuildInput> {
  readonly name = 'switch_to_build';
  readonly description =
    "Call this first, and only this, when the request needs more than your tools: a redesign, a new page or section, reworking several sections, or a tool you don't have. The request is handed to a design mode with every editing tool. Don't reply to the owner yourself.";
  readonly input = SwitchToBuildInputSchema;
  readonly kind = 'ui';

  label(): string {
    return 'Getting ready for a bigger change…';
  }

  execute(_ctx: ToolContext, input: SwitchToBuildInput): Promise<ToolResult> {
    return Promise.resolve({ ok: true, switching: true, why: input.why });
  }
}
