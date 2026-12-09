import { Injectable } from '@nestjs/common';
import type { ChatCard } from '@repo/shared/agent';
import { type CreateAiKeyInput, CreateAiKeyInputSchema } from '@repo/shared/app';
import { AgentTool } from '../../chat/tools/agent-tool.decorator';
import type {
  AgentTool as IAgentTool,
  ToolContext,
  ToolResult,
} from '../../chat/tools/agent-tool.interface';

/**
 * AI-KEYS-PLAN AK8.4: a secret AI key for one of the owner's other tools (Zapier, a script, another server). Shows a card
 * in the chat; the owner clicks Create and sees the key once. The key never reaches the chat or the model. Not for the
 * site's own AI: `useAI` uses the site key by itself.
 */
@Injectable()
@AgentTool()
export class CreateAiKeyTool implements IAgentTool<CreateAiKeyInput> {
  readonly name = 'create_ai_key';
  readonly description =
    "Offer the owner a secret AI key for one of their OTHER tools (Zapier, Make, a script, another app's server), on an OpenAI-compatible API paid from their credits. Shows a card; they click Create and see the key once, you never do. Only when the owner asks for a key or API access. Never for the site itself: its AI runs through useAI with tasks in app/ai.json, no key needed. Turn on the ai capability first.";
  readonly input = CreateAiKeyInputSchema;
  readonly kind = 'ui' as const;

  label(): string {
    return 'Preparing an AI key…';
  }

  async execute(ctx: ToolContext, input: CreateAiKeyInput): Promise<ToolResult> {
    if (!(ctx.project.capabilities ?? []).includes('ai')) {
      return {
        ok: false,
        error: {
          code: 'CAPABILITY_OFF',
          message: 'AI is off for this project.',
          hint: 'Call enable_capability with ai first, then create_ai_key again.',
        },
      };
    }
    return {
      ok: true,
      summary: `A card to create the key "${input.name}" is in the chat. The owner clicks Create and copies it there; you never see it. Tell them it's shown once, and that it works with any OpenAI SDK (base URL and examples are in the card and the AI tab).`,
      name: input.name,
      monthlyCapCredits: input.monthlyCapCredits ?? null,
    };
  }

  toCard(result: ToolResult): ChatCard | null {
    if (!result.ok) return null;
    return {
      kind: 'ai_key',
      name: result.name as string,
      monthlyCapCredits: (result.monthlyCapCredits as number | null) ?? null,
      requestedAt: new Date().toISOString(),
    };
  }
}
