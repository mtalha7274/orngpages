import { PRODUCT_NAME } from '../brand';

/**
 * MCP-FIRST-PLAN MF3.1: how to connect each AI app, in one place. The builder's connect cards and the help page
 * (`/help/connect-ai-tools`) both read it, so they never disagree. Checked against each app's own pages 2026-12-06
 * (section 4 of the plan). `{url}` in a step stands for our MCP address on the host the owner is using.
 */

export const MCP_HOST_IDS = [
  'claude',
  'chatgpt',
  'gemini',
  'claude-code',
  'codex',
  'antigravity',
  'vscode',
  'cursor',
] as const;
export type McpHostId = (typeof MCP_HOST_IDS)[number];

/** One step. `copy`: text with a copy button (the address or a command); `href`: a page to open. */
export interface McpHostStep {
  text: string;
  copy?: string;
  href?: string;
}

export interface McpHost {
  id: McpHostId;
  name: string;
  /** `card`: one of the three big cards; `other`: under "Other apps" (for technical owners). */
  group: 'card' | 'other';
  /** One line under the name on the card. */
  tagline: string;
  /** Who can use it, in plain words. */
  plans: string;
  steps: readonly McpHostStep[];
  /** What it can't do, said before the owner starts (MF3.5). Null when there's nothing to warn about. */
  limits: string | null;
  /** False when some plans or places can't make changes: the card then suggests Claude. */
  changesOnEveryPlan: boolean;
  /** Phones, in plain words. Null for desktop-only tools. */
  phone: string | null;
}

/** The address placeholder in a step. */
export const MCP_URL_PLACEHOLDER = '{url}';
/** The server's name in a command or config (`orngpages`, or `orngpages-dev` outside production). */
export const MCP_NAME_PLACEHOLDER = '{name}';
/** The name the owner types into an app's form: the product's name, or the dev name outside production. */
export const MCP_TITLE_PLACEHOLDER = '{title}';

/**
 * Our MCP server's name in an app's settings. Outside production it's `orngpages-dev`, so a developer's dev and real
 * connections sit side by side in one app instead of replacing each other. The server reports the same name.
 */
export function mcpServerName(production: boolean): string {
  return production ? 'orngpages' : 'orngpages-dev';
}

const SUGGEST_CLAUDE = 'Claude works on every plan, including Free.';

export const MCP_HOSTS: readonly McpHost[] = [
  {
    id: 'claude',
    name: 'Claude',
    group: 'card',
    tagline: 'On claude.ai, desktop and phone.',
    plans:
      'Every Claude plan. On Free you can add one custom connector. On a Team plan, an owner adds it once in Organization settings, then each member clicks Connect.',
    steps: [
      {
        text: 'Open Connectors and click "Add custom connector".',
        href: 'https://claude.ai/customize/connectors',
      },
      { text: 'Name it {title}, paste this address and click Add.', copy: '{url}' },
      { text: 'Click Connect, sign in and pick this project.' },
      { text: 'In a chat, turn on {title} under + and Connectors.' },
    ],
    limits: null,
    changesOnEveryPlan: true,
    phone: 'Works in the Claude phone app once you add it on the web or the desktop app.',
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    group: 'card',
    tagline: 'On chatgpt.com.',
    plans: 'Every ChatGPT plan, Free included.',
    steps: [
      { text: 'Open Plugins and click +.', href: 'https://chatgpt.com/plugins' },
      {
        text: 'Choose "Add custom MCP server", name it {title} and paste this address.',
        copy: '{url}',
      },
      { text: 'Pick OAuth, tick "I understand" and create it.' },
      { text: 'Install it, sign in and pick this project.' },
    ],
    // MCP-FIRST-PLAN MF3.5 (you, 2026-12-07): custom MCP servers now work on ChatGPT Free too.
    limits: null,
    changesOnEveryPlan: true,
    phone: 'Set it up on the web. Changes from the phone app may be turned off.',
  },
  {
    id: 'gemini',
    name: 'Gemini',
    group: 'card',
    tagline: 'On gemini.google.com.',
    plans:
      'A personal Google account in the US, 18 or older, using Gemini in English with History turned on.',
    steps: [
      {
        text: 'In Gemini, open Settings, Connected Apps, Custom apps.',
        href: 'https://gemini.google.com',
      },
      { text: 'Click "Add a custom app" and paste this address.', copy: '{url}' },
      { text: 'Sign in and pick this project.' },
    ],
    limits: `Only personal Google accounts in the US for now. ${SUGGEST_CLAUDE}`,
    changesOnEveryPlan: false,
    phone: 'Set it up on the web, then it works in the phone app.',
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    group: 'other',
    tagline: 'In a terminal.',
    plans: 'Any Claude plan that includes Claude Code.',
    steps: [
      {
        text: 'Run this in a terminal.',
        copy: 'claude mcp add --transport http {name} {url}',
      },
      { text: 'In Claude Code, type /mcp, pick {name} and sign in.' },
    ],
    limits: null,
    changesOnEveryPlan: true,
    phone: null,
  },
  {
    id: 'codex',
    name: 'Codex',
    group: 'other',
    tagline: 'In a terminal.',
    plans: 'Any ChatGPT plan that includes Codex.',
    steps: [
      { text: 'Run this in a terminal.', copy: 'codex mcp add {name} --url {url}' },
      { text: 'Then sign in with this.', copy: 'codex mcp login {name}' },
    ],
    limits: null,
    changesOnEveryPlan: true,
    phone: null,
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    group: 'other',
    tagline: 'In a terminal.',
    plans: 'Any Antigravity account.',
    steps: [
      { text: 'Run this in a terminal.', copy: 'agy mcp add --type http {name} {url}' },
      { text: `Sign in to ${PRODUCT_NAME} when it asks.` },
    ],
    limits: null,
    changesOnEveryPlan: true,
    phone: null,
  },
  {
    id: 'vscode',
    name: 'VS Code',
    group: 'other',
    tagline: 'In a terminal, with VS Code installed.',
    plans: 'Any VS Code with an AI chat that supports MCP.',
    steps: [
      {
        text: 'Run this in a terminal.',
        copy: `code --add-mcp '{"name":"{name}","type":"http","url":"{url}"}'`,
      },
      { text: `Start the server in VS Code and sign in to ${PRODUCT_NAME}.` },
    ],
    limits: null,
    changesOnEveryPlan: true,
    phone: null,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    group: 'other',
    tagline: 'In the Cursor app.',
    plans: 'Any Cursor plan.',
    steps: [
      {
        text: `Add this to ~/.cursor/mcp.json (or .cursor/mcp.json in a folder), then sign in to ${PRODUCT_NAME} when Cursor asks.`,
        copy: '{"mcpServers":{"{name}":{"url":"{url}"}}}',
      },
    ],
    limits: null,
    changesOnEveryPlan: true,
    phone: null,
  },
];

export function mcpHost(id: McpHostId): McpHost {
  const host = MCP_HOSTS.find((candidate) => candidate.id === id);
  if (!host) throw new Error(`Unknown MCP host ${id}`);
  return host;
}

export function isMcpHostId(value: unknown): value is McpHostId {
  return typeof value === 'string' && (MCP_HOST_IDS as readonly string[]).includes(value);
}

/** A host's steps with our address and name filled in (`production`: false on dev, for the `-dev` name). */
export function mcpHostSteps(host: McpHost, url: string, production = true): McpHostStep[] {
  const name = mcpServerName(production);
  const fill = (text: string) =>
    text
      .replaceAll(MCP_URL_PLACEHOLDER, url)
      .replaceAll(MCP_NAME_PLACEHOLDER, name)
      .replaceAll(MCP_TITLE_PLACEHOLDER, production ? PRODUCT_NAME : name);
  return host.steps.map((step) => ({
    ...step,
    text: fill(step.text),
    ...(step.copy === undefined ? {} : { copy: fill(step.copy) }),
  }));
}

/** MF3.3: what the owner pastes into their AI once it's connected. */
export function mcpReadyPrompt(projectName: string): string {
  return `Open my ${PRODUCT_NAME} project "${projectName}" and build it. Start with get_handoff.`;
}

const plainName = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** MF3.9: the app a connection's name stands for ("Claude Code", "claude-code"), if we list it: for its logo. */
export function hostForClient(clientName: string): McpHost | null {
  const name = plainName(clientName);
  return (
    MCP_HOSTS.find((host) => plainName(host.name) === name || plainName(host.id) === name) ?? null
  );
}
