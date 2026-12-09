import { SOURCE_GROUP_LABELS, SOURCE_GROUPS } from '@repo/shared';
import { type GetAnalyticsInput, GetAnalyticsInputSchema } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { AgentTool } from '../chat/tools/agent-tool.decorator';
import type {
  AgentTool as IAgentTool,
  ToolContext,
  ToolResult,
} from '../chat/tools/agent-tool.interface';
import { AnalyticsQueryService } from './analytics-query.service';

const RANGE_WORDS = {
  today: 'today',
  '7d': 'the last 7 days',
  '30d': 'the last 30 days',
  '12m': 'the last 12 months',
} as const;

/** ANALYTICS-SEO-PLAN AS3.4: the Analytics page's numbers for the chat, so the agent answers from data, not guesses. */
@Injectable()
@AgentTool()
export class GetAnalyticsTool implements IAgentTool<GetAnalyticsInput> {
  readonly name = 'get_analytics';
  readonly description =
    "Read the live site's visits, visitors, page views, sources, top pages, countries, devices and actions (leads, calls, orders, sign-ups with where they came from) for a range. Use it whenever the owner asks how the site is doing; never guess numbers. Visitors are counted once a day; numbers are close, not exact.";
  readonly input = GetAnalyticsInputSchema;
  readonly kind = 'read';

  constructor(private readonly analytics: AnalyticsQueryService) {}

  label(): string {
    return 'Checking your visitors…';
  }

  async execute(ctx: ToolContext, input: GetAnalyticsInput): Promise<ToolResult> {
    if (!ctx.project.publishedAt) {
      return {
        ok: true,
        published: false,
        summary:
          "The site isn't published yet, so there are no visits to count. Counting starts when it goes live.",
      };
    }
    const data = await this.analytics.read(ctx.project.id, { range: input.range, group: 'all' });
    return {
      ok: true,
      published: true,
      period: `${RANGE_WORDS[input.range]} (${data.from} to ${data.to}, ${data.timeZone})`,
      totals: data.totals,
      previousPeriod: data.previous,
      bySourceGroup: Object.fromEntries(
        SOURCE_GROUPS.filter((group) => data.groups[group] > 0).map((group) => [
          SOURCE_GROUP_LABELS[group],
          data.groups[group],
        ]),
      ),
      topSources: data.breakdowns.source,
      topPages: data.breakdowns.page,
      countries: data.breakdowns.country,
      devices: data.breakdowns.device,
      campaigns: data.breakdowns.campaign,
      actions: data.actions.filter((action) => action.count > 0),
      note: "Visits after 30 idle minutes count as a new visit. The owner's own visits from the builder's links are not counted. Ad blockers hide some visits.",
    };
  }
}
