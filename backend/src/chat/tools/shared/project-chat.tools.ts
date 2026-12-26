import { Injectable } from '@nestjs/common';
import { McpBusinessTools } from '../../../mcp/server/business.tools';
import { McpFindTools } from '../../../mcp/server/find.tools';
import { AgentToolSource } from '../agent-tool.decorator';
import type { AgentTool } from '../agent-tool.interface';
import { sharedTool, type SharedToolSpec } from './shared-tool';
import { SharedToolRunner } from './shared-tool-runner';

/**
 * EXTERNAL-BACKEND-PLAN EB9.2: what a connected AI could do on a project and our own chat couldn't. The rest it has
 * under a name of its own, or doesn't need: `mcp-parity.test.ts` says which, for every tool.
 */
export const PROJECT_CHAT_TOOLS: readonly SharedToolSpec[] = [
  {
    name: 'list_contacts',
    kind: 'read',
    label: () => 'Reading your leads…',
    // Written by visitors of the live site, the one place anyone can put words in front of the model.
    untrustedFields: ['contacts'],
    maxCalls: 4,
    maxResultChars: 24_000,
  },
  {
    name: 'list_images',
    kind: 'read',
    label: () => 'Looking through your images…',
    maxCalls: 4,
  },
  {
    name: 'set_site_icon',
    kind: 'action',
    label: () => 'Setting the browser tab icon…',
    maxCalls: 3,
  },
  {
    name: 'update_project',
    kind: 'action',
    label: () => 'Changing the project’s name…',
    summary: ({ name }) => (typeof name === 'string' ? `Saved: this project is “${name}”` : null),
    maxCalls: 2,
  },
];

@AgentToolSource()
@Injectable()
export class ProjectChatTools {
  constructor(
    private readonly find: McpFindTools,
    private readonly business: McpBusinessTools,
    private readonly runner: SharedToolRunner,
  ) {}

  tools(): AgentTool[] {
    const defs = new Map(
      [...this.find.defs(), ...this.business.defs()].map((def) => [def.name, def]),
    );
    return PROJECT_CHAT_TOOLS.map(
      (spec) => sharedTool(defs.get(spec.name)!, spec, this.runner) as AgentTool,
    );
  }
}
