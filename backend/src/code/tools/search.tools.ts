import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AgentTool } from '../../chat/tools/agent-tool.decorator';
import type {
  AgentTool as IAgentTool,
  ToolContext,
  ToolResult,
} from '../../chat/tools/agent-tool.interface';
import { CodeStoreService } from '../code-store.service';
import { buildUsageIndex, findUsages } from '../usage-index';

/** DYNAMIC-SITES-PLAN §20.5, DY2.8: hits per search, plus a count of the rest. */
export const MAX_SEARCH_HITS = 40;

const SearchFilesInputSchema = z.object({
  query: z
    .string()
    .min(1)
    .max(200)
    .describe('Text to find, or a regular expression when regex is true.'),
  regex: z.boolean().optional(),
  caseSensitive: z.boolean().optional(),
  path: z
    .string()
    .max(200)
    .optional()
    .describe(
      'Only files whose path starts with this, e.g. "src/pages/" or "src/components/ProductCard.tsx".',
    ),
});
type SearchFilesInput = z.infer<typeof SearchFilesInputSchema>;

/**
 * DY2.8: like grep over the site's files, already in memory, so there's no index to go stale (how Claude Code finds
 * code). Each hit is `path:line: text` with the line before and after.
 */
@Injectable()
@AgentTool()
export class SearchFilesTool implements IAgentTool<SearchFilesInput> {
  readonly name = 'search_files';
  readonly description = `Find where text appears in the site's files (like grep): returns up to ${MAX_SEARCH_HITS} hits as path:line with the lines around them. Use it to find the file to edit before reading files one by one.`;
  readonly input = SearchFilesInputSchema;
  readonly kind = 'read';

  constructor(private readonly store: CodeStoreService) {}

  label(input: SearchFilesInput): string {
    return `Searching for "${input.query.slice(0, 40)}"…`;
  }

  async execute(ctx: ToolContext, input: SearchFilesInput): Promise<ToolResult> {
    const files = await this.store.readFiles(ctx.project.id);
    let matcher: (line: string) => boolean;
    if (input.regex) {
      let pattern: RegExp;
      try {
        pattern = new RegExp(input.query, input.caseSensitive ? '' : 'i');
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'BAD_PATTERN',
            message: `Not a valid regular expression: ${(error as Error).message}`,
          },
        };
      }
      matcher = (line) => line.length <= 2000 && pattern.test(line);
    } else {
      const needle = input.caseSensitive ? input.query : input.query.toLowerCase();
      matcher = (line) => (input.caseSensitive ? line : line.toLowerCase()).includes(needle);
    }
    const hits: string[] = [];
    let total = 0;
    for (const [path, content] of [...files].toSorted(([a], [b]) => a.localeCompare(b))) {
      if (input.path && !path.startsWith(input.path)) {
        continue;
      }
      const lines = content.split('\n');
      for (const [index, line] of lines.entries()) {
        if (!matcher(line)) {
          continue;
        }
        total += 1;
        if (hits.length < MAX_SEARCH_HITS) {
          const around = [index - 1, index, index + 1]
            .filter((at) => at >= 0 && at < lines.length)
            .map(
              (at) =>
                `${at === index ? '>' : ' '}${String(at + 1).padStart(4)}| ${lines[at]!.slice(0, 200)}`,
            );
          hits.push(`${path}:${index + 1}\n${around.join('\n')}`);
        }
      }
    }
    return {
      ok: true,
      total,
      hits,
      ...(total > hits.length
        ? { more: `${total - hits.length} more hits; narrow the query or pass path.` }
        : {}),
    };
  }
}

const FindUsagesInputSchema = z
  .object({
    collection: z.string().max(40).optional().describe('A collection name, e.g. "products".'),
    component: z
      .string()
      .max(60)
      .optional()
      .describe('A @orngpages/site-kit export, e.g. "Price" or "LeadForm".'),
    file: z.string().max(200).optional().describe('A site file, to see which files import it.'),
  })
  .refine(
    (input) => input.collection || input.component || input.file,
    'Pass collection, component or file.',
  );
type FindUsagesInput = z.infer<typeof FindUsagesInputSchema>;

/** DY2.9: which files use a collection, a kit export or a file, from the code's imports and data hooks. */
@Injectable()
@AgentTool()
export class FindUsagesTool implements IAgentTool<FindUsagesInput> {
  readonly name = 'find_usages';
  readonly description =
    'Which files use a collection (useQuery("products")…), a kit component, or import a given file. Use it to find every page a change affects.';
  readonly input = FindUsagesInputSchema;
  readonly kind = 'read';

  constructor(private readonly store: CodeStoreService) {}

  label(): string {
    return 'Finding where that is used…';
  }

  async execute(ctx: ToolContext, input: FindUsagesInput): Promise<ToolResult> {
    const index = buildUsageIndex(await this.store.readFiles(ctx.project.id));
    const files = findUsages(index, input);
    return {
      ok: true,
      files: files.map((path) => ({
        path,
        importedBy: index[path]?.importedBy ?? [],
      })),
      ...(input.file && index[input.file] ? { imports: index[input.file]!.imports } : {}),
    };
  }
}
