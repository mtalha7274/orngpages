import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PRODUCT_NAME } from '@repo/shared';
import { kitReferenceTopic, projectLayoutLines } from '../mcp/server/instructions';
import { MCP_SERVER_NAME } from './terminal-mcp';
import { STATE_DIR } from './terminal-paths';

/** The longer references, read when needed (AGENTS.md points at them). */
const REFERENCE_DIR = `${STATE_DIR}/reference`;

/**
 * OPEN-SOURCE-PLAN OS5.2: the folder's `AGENTS.md` (Codex and most CLIs read it) for the owner's own AI in the
 * terminal: how the folder is saved, the project's layout and our site rules. Generated from the same sources as the
 * MCP guide and our agent's prompt (`agent-rules.ts`, the kit and app references), so it can't drift from the build
 * gate that enforces them.
 */
export function agentsMd(options: { mcp?: boolean } = {}): string {
  return [
    `# This is a ${PRODUCT_NAME} site`,
    '',
    `This folder is a ${PRODUCT_NAME} project, written out for the terminal. It is a small React site that ${PRODUCT_NAME} builds and hosts; there is no package.json to install and nothing to run here.`,
    '',
    '## How saving works',
    `- Every file you change here is saved to the project a moment later, through the same check as every other change: it must parse, type check, bundle and render. If it doesn't, nothing is saved and the folder keeps your version so you can fix it.`,
    `- After each change, read \`${STATE_DIR}/last-save.md\`: it says whether it was saved, or exactly why not (with the problems to fix).`,
    '- Several files changed within a moment of each other are saved together as one change, which the owner can undo in the builder.',
    `- The builder's own AI, the Code view and other connected apps change the project too. Their changes appear here by themselves. If you and they changed the same file, theirs is kept here and yours is moved to \`${STATE_DIR}/conflicts/\`: read both and make your change again on the current file.`,
    '- Files the owner locked in the Code view, and the generated files listed below, are put back if you change them. Ask the owner instead.',
    `- Hidden files and folders (starting with \`.\`), this file and CLAUDE.md are never part of the site.`,
    '',
    ...projectLayoutLines({ terminal: true }),
    '## Rules',
    kitReferenceTopic('modules'),
    '',
    kitReferenceTopic('rules'),
    '',
    "- Images come from the site's own uploads or images.pexels.com.",
    '- Leave out facts only the owner knows (phone, prices, hours) instead of making them up; never write placeholder text like "555-0100" or "Lorem ipsum".',
    ...(options.mcp
      ? [
          `- The \`${MCP_SERVER_NAME}\` MCP server is already connected for Claude Code and Codex here. It is this ${PRODUCT_NAME} install: use it to look at the site (screenshots), run the checks, test an app, read its records and visitors' messages, and publish or connect a domain when the owner asks. This project's id is in \`${STATE_DIR}/project-id\`. Other ${PRODUCT_NAME} connectors (claude.ai's, for one) reach a different account and don't have this project.`,
          "- Change the site's files here in the folder, not with the MCP server's file tools: the folder saves them.",
        ]
      : ["- Publishing, domains and the app's data are done in the builder, not here."]),
    '',
    '## References',
    `- \`${REFERENCE_DIR}/components.md\`: the site kit's components and how to use them.`,
    `- \`${REFERENCE_DIR}/apps.md\`: apps (data, sign-in, actions) in \`app/*.json\`.`,
    '',
  ].join('\n');
}

/** Claude Code reads CLAUDE.md and follows its `@` imports, so one copy of the rules serves both. */
export function claudeMd(): string {
  return ['@AGENTS.md', ''].join('\n');
}

/** OS5.2: writes the rules files and the references into the folder (on every open, so they follow updates). */
export async function writeRulesFiles(
  folder: string,
  options: { mcp?: boolean } = {},
): Promise<void> {
  await mkdir(join(folder, REFERENCE_DIR), { recursive: true });
  await Promise.all([
    writeFile(join(folder, 'AGENTS.md'), agentsMd(options), 'utf8'),
    writeFile(join(folder, 'CLAUDE.md'), claudeMd(), 'utf8'),
    writeFile(
      join(folder, REFERENCE_DIR, 'components.md'),
      `${kitReferenceTopic('components')}\n`,
      'utf8',
    ),
    writeFile(join(folder, REFERENCE_DIR, 'apps.md'), `${kitReferenceTopic('apps')}\n`, 'utf8'),
  ]);
}
