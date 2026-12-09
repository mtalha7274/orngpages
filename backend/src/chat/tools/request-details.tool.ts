import { withSettingPrefill, type DetailField } from '@repo/shared/agent';
import { RequestDetailsInputSchema, type RequestDetailsInput } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';

/**
 * APP-INTENT-PLAN AD9: a form in the chat for facts only the owner knows, instead of a numbered list of questions.
 * Ends the turn like `present_options`. What the owner saves comes back as data on their next message (AD10);
 * business details (phone, hours…) are saved to the settings before the AI runs again.
 */
@Injectable()
@AgentTool()
export class RequestDetailsTool implements IAgentTool<RequestDetailsInput> {
  readonly name = 'request_details';
  readonly description =
    "Show the owner a short form for facts only they know (phone, email, address, opening hours, service area, socials, prices, policies), instead of asking in a list. Use it whenever you need two or more such facts. Ask only for what's missing; known business details are filled in for them. Up to 8 fields. Never ask for passwords, card numbers or API keys here: keys go through request_secret. Their answers arrive with their next message: in a first or planned build the form is shown when the build ends, so keep building; otherwise it ends your turn.";
  readonly input = RequestDetailsInputSchema;
  readonly kind = 'ui';
  readonly endsTurn = true;

  label(): string {
    return 'Asking for your details…';
  }

  execute(ctx: ToolContext, input: RequestDetailsInput): Promise<ToolResult> {
    const fields: DetailField[] = input.fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required,
      ...(field.options ? { options: field.options } : {}),
      ...(field.prefill ? { prefill: field.prefill } : {}),
      ...(field.hint ? { hint: field.hint } : {}),
    }));
    return Promise.resolve({
      ok: true,
      title: input.title,
      intro: input.intro,
      // What the settings already say wins over the model's guess.
      fields: withSettingPrefill(fields, ctx.project.siteSettings),
      // For the model (and an older app without the form card): what was asked.
      asked: input.fields.map((field) => field.label).join(', '),
    });
  }
}
