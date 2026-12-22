import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CAPABILITIES, CapabilityIdSchema, type CapabilityId } from '@repo/shared/app';
import { OWNER_ONLY_CAPABILITIES } from '@repo/shared';
import { BUILT_IN_BACKEND_OFF } from '../../platform/built-in-backend.policy';
import { notAllowed } from '../../chat/tools/tool-executor';
import { AgentTool } from '../../chat/tools/agent-tool.decorator';
import type {
  AgentTool as IAgentTool,
  ToolContext,
  ToolResult,
} from '../../chat/tools/agent-tool.interface';
import {
  BuiltInBackendOffError,
  CapabilityOnSupabaseError,
  CapabilityUnavailableError,
  ProjectCapabilitiesService,
} from '../capabilities/project-capabilities.service';

const Input = z.object({
  capabilities: z.array(CapabilityIdSchema).min(1).max(6),
  reason: z.string().max(200).describe('Why the request needs it, in plain words.'),
});
type EnableCapabilityInput = z.infer<typeof Input>;

const labels = (ids: readonly CapabilityId[]) => {
  const names = ids.map((id) => CAPABILITIES[id].label);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
};

/**
 * CAPABILITIES-PLAN CB3: the AI turns on what a request needs (Leads, Database, Users, File storage, Secrets, Store), the way
 * the owner does from ⌘K in the project panel. The chat shows a row; the panel shows the new capability at once.
 */
@Injectable()
@AgentTool()
export class EnableCapabilityTool implements IAgentTool<EnableCapabilityInput> {
  readonly name = 'enable_capability';
  readonly kind = 'mutate' as const;
  readonly input = Input;
  readonly description =
    "Turn on project capabilities the request needs, before building with them: leads (an inbox for the site's form submissions; turn it on whenever the site has or gets a <LeadForm>), database (tables, actions, live updates), users (visitor sign-in, private pages and data; turns on database), files (visitor uploads; turns on users), secrets (encrypted API keys), store (products, cart, checkout), chatbot (a chat popup answering visitors from the site's pages; only when the owner asks for a chatbot), ai (AI features inside the app: tasks in app/ai.json called with useAI, and keys for the owner's other tools). Only what the requested features need; a brochure site needs at most leads. Already-on capabilities are fine to repeat.";

  constructor(private readonly capabilities: ProjectCapabilitiesService) {}

  label(input: EnableCapabilityInput): string {
    return `Turning on ${labels(input.capabilities)}…`;
  }

  async execute(ctx: ToolContext, input: EnableCapabilityInput): Promise<ToolResult> {
    // TEAMS-PLAN §3: capabilities that take money or keys are the owner's to turn on.
    if (ctx.rights && !ctx.rights.has('owner')) {
      const owners = input.capabilities.filter((id) => OWNER_ONLY_CAPABILITIES.includes(id));
      if (owners.length > 0) return notAllowed(`turn on ${labels(owners)}`);
    }
    try {
      const { enabled, added } = await this.capabilities.enable(
        ctx.project.id,
        ctx.user.id,
        input.capabilities,
      );
      ctx.project.capabilities = enabled;
      return {
        ok: true,
        summary:
          added.length > 0
            ? `Turned on ${labels(added)}`
            : `${labels(input.capabilities)} already on`,
        capabilities: enabled,
        added,
        unlocks: enabled.map((id) => `${CAPABILITIES[id].label}: ${CAPABILITIES[id].forAgent}`),
      };
    } catch (error) {
      if (error instanceof CapabilityUnavailableError) {
        return {
          ok: false,
          error: {
            code: 'CAPABILITY_UNAVAILABLE',
            message: `${CAPABILITIES[error.capability].label} isn't available on this account.`,
            hint: "Tell the owner plainly that this part can't be built yet, build everything else, and don't fake it with static pages.",
          },
        };
      }
      if (error instanceof BuiltInBackendOffError) {
        return {
          ok: false,
          error: {
            code: BUILT_IN_BACKEND_OFF.code,
            message: BUILT_IN_BACKEND_OFF.message,
            hint: "Tell the owner plainly that this part is built on their own Supabase: they connect it on the project's Backend page and build it with their own connected AI. Build everything else, and don't fake it with static pages.",
          },
        };
      }
      if (error instanceof CapabilityOnSupabaseError) {
        return {
          ok: false,
          error: {
            code: 'NOT_AVAILABLE',
            message: (error.getResponse() as { message: string }).message,
            hint: 'Sign-in and files are built on Supabase in this project.',
          },
        };
      }
      throw error;
    }
  }
}
