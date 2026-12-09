import { type SeoReviewInput, SeoReviewInputSchema } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { AgentTool } from '../chat/tools/agent-tool.decorator';
import type {
  AgentTool as IAgentTool,
  ToolContext,
  ToolResult,
} from '../chat/tools/agent-tool.interface';
import { SeoReviewService } from './seo-review.service';

/** ANALYTICS-SEO-PLAN AS4.4: the same findings the owner sees on the SEO & AI search page, for the agent to fix. */
@Injectable()
@AgentTool()
export class SeoReviewTool implements IAgentTool<SeoReviewInput> {
  readonly name = 'seo_review';
  readonly description =
    "Check how the site will show up on Google and in AI answers: each page's search title and description, headings, image alt text, business facts, broken links. Returns findings by impact with the fix for each. Run it after adding or renaming pages, and when the owner asks about SEO, Google or being found. When they only asked a question, answer with the two or three findings that matter most and offer to fix them; don't change anything yet. After you changed pages yourself, fix what it finds that you can.";
  readonly input = SeoReviewInputSchema;
  readonly kind = 'read';

  constructor(private readonly review: SeoReviewService) {}

  label(): string {
    return 'Checking how Google sees your site…';
  }

  async execute(ctx: ToolContext): Promise<ToolResult> {
    const review = await this.review.review(ctx.project);
    return {
      ok: true,
      published: review.published,
      hiddenFromSearch: review.search.hidden,
      findings: review.findings.slice(0, 15).map((finding) => ({
        impact: finding.impact,
        problem: finding.title,
        why: finding.detail,
        page: finding.page,
        fix:
          finding.fix?.kind === 'ai'
            ? finding.fix.message
            : finding.fix?.kind === 'redirect'
              ? `The owner can send ${finding.fix.fromPath} to a page on the SEO & AI search page.`
              : finding.fix?.kind === 'show-in-search'
                ? 'Only the owner can turn "Show in search engines" back on, on the SEO & AI search page.'
                : finding.fix?.kind === 'publish'
                  ? 'Publish the site.'
                  : undefined,
      })),
      pages: review.pages
        .filter((page) => page.inSearch)
        .map((page) => ({ path: page.path, title: page.title, description: page.description })),
      howToFix:
        "Titles and descriptions are each page's title and description in site.json (update_page_settings, or edit site.json). Business facts are update_site_settings.",
    };
  }
}
