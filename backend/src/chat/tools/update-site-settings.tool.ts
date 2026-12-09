import { UpdateSiteSettingsInputSchema, type UpdateSiteSettingsInput } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { lockProject } from '../../database/lock-project';
import { withTx } from '../../database/with-tx';
import { saveSiteSettings } from '../../projects/save-site-settings';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';

/** B9.3.3: the business's saved details. They feed Google's listing (JSON-LD) and leads, not the pages' code,
 * so they're saved on the project directly; visible text changes go through the file tools. */
@Injectable()
@AgentTool()
export class UpdateSiteSettingsTool implements IAgentTool<UpdateSiteSettingsInput> {
  readonly name = 'update_site_settings';
  readonly description =
    "Update the business's saved details (phone, email, address, hours, booking link, socials) used for Google's business listing and leads. This does NOT change text on the pages: when a detail changes, also edit it in the site's files (a new business name: `name` and the page titles in site.json, plus anywhere it's written out). Pass only the fields that should change.";
  readonly input = UpdateSiteSettingsInputSchema;
  readonly kind = 'mutate';

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  label(): string {
    return 'Updating your business details…';
  }

  async execute(ctx: ToolContext, input: UpdateSiteSettingsInput): Promise<ToolResult> {
    await withTx(this.dataSource, async (manager) => {
      const project = await lockProject(manager, ctx.project.id);
      await saveSiteSettings(manager, project, input.settings);
    });
    return {
      ok: true,
      summary: `Updated ${Object.keys(input.settings).join(', ')}`,
      settingsChanged: true,
    };
  }
}
