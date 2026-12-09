import { VerifyProjectTool } from '../../apps/tools/verify-project.tool';
import { CreateAiKeyTool } from '../../apps/tools/create-ai-key.tool';
import { EnableCapabilityTool } from '../../apps/tools/enable-capability.tool';
import { GetDomainStatusTool } from './get-domain-status.tool';
import { GetAnalyticsTool } from '../../analytics/get-analytics.tool';
import { SeoReviewTool } from '../../seo/seo-review.tool';
import { GetPublishStatusTool } from './get-publish-status.tool';
import { PresentOptionsTool } from './present-options.tool';
import { PublishSiteTool } from './publish-site.tool';
import { ReadLinkTool } from './read-link.tool';
import { ReadAttachmentTool } from '../../agent/attachments/read-attachment.tool';
import { RequestDetailsTool } from './request-details.tool';
import { SearchStockPhotosTool } from './search-stock-photos.tool';
import { UpdateSiteSettingsTool } from './update-site-settings.tool';
import { UpdatePlanTool } from './update-plan.tool';
import { StartDomainConnectionTool } from './start-domain-connection.tool';
import { SwitchToBuildTool } from './switch-to-build.tool';
import { ImportSiteTool } from './import-site.tool';
import { APP_TOOLS } from '../../apps/tools/app.tools';
import { AddBlockTool } from '../../code/tools/block.tools';
import { CODE_TOOL_PROVIDERS } from '../../code/tools/code.tools';

/** Every B9.3/B10.6/B11.4/B12.6 tool provider — registered on `ChatModule` and discovered by `ToolRegistry`
 * (B9.2.3). */
export const AGENT_TOOL_PROVIDERS = [
  // CODE-SITE-PLAN §5: the site is code; these replace the section tools.
  ...CODE_TOOL_PROVIDERS,
  // PROTOTYPE-QUALITY-PLAN PQ5.5: sections from the block library.
  AddBlockTool,
  GetPublishStatusTool,
  PublishSiteTool,
  StartDomainConnectionTool,
  GetDomainStatusTool,
  // ANALYTICS-SEO-PLAN AS3.4.
  GetAnalyticsTool,
  // AS4.4.
  SeoReviewTool,
  UpdateSiteSettingsTool,
  SearchStockPhotosTool,
  ReadLinkTool,
  // CHAT-ATTACHMENTS-PLAN FA5.2: text files the owner attached in this chat.
  ReadAttachmentTool,
  PresentOptionsTool,
  // APP-INTENT-PLAN AD9: a form for facts only the owner knows.
  RequestDetailsTool,
  UpdatePlanTool,
  SwitchToBuildTool,
  ImportSiteTool,
  // DYNAMIC-SITES-PLAN DY2.3: offered only to accounts with the `apps` flag (lanes.ts `APP_LANE_TOOLS`).
  ...APP_TOOLS,
  VerifyProjectTool,
  // CAPABILITIES-PLAN CB3: every lane can turn on what a request needs.
  EnableCapabilityTool,
  // AI-KEYS-PLAN AK8.4: a key for the owner's other tools, made by the owner from a card.
  CreateAiKeyTool,
];
