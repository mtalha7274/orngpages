import type { PublicPlatformStatus } from '@repo/shared';
import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { SignupGate } from '../auth/signup-gate';
import { AppConfigService } from '../config/app-config.service';
import { BuilderChatPolicy } from './builder-chat.policy';
import { PlatformSettingsService } from './platform-settings.service';

/**
 * MCP-FIRST-PLAN MF2.2 and MF9.2: the site-wide switch for visitors who aren't signed in (the landing page's copy and
 * template links). Cheap: the setting is cached in memory (30 seconds), and the answer for a minute in browsers.
 */
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly policy: BuilderChatPolicy,
    private readonly settings: PlatformSettingsService,
    private readonly config: AppConfigService,
    private readonly gate: SignupGate,
  ) {}

  @Public()
  @Get('status')
  @Header('Cache-Control', 'public, max-age=60')
  async status(): Promise<PublicPlatformStatus> {
    // `mcp`: connecting your own AI is on for everyone (the landing page with both, you 2026-12-07).
    const [builderChat, mcpEveryone, signupOpen, builtInBackend] = await Promise.all([
      this.policy.siteWide(),
      this.settings.get('feature.mcp.everyone'),
      this.gate.isOpen(),
      this.settings.get('feature.builtInBackend.everyone'),
    ]);
    const auth = this.config.get('auth');
    return {
      builderChat,
      mcp: this.config.get('core').MCP_SERVER_ENABLED && mcpEveryone,
      singleOwner: this.gate.singleOwner,
      signupOpen,
      builtInBackend,
      // OS2.2.3: the sign-in page's Google button on a self-hosted install.
      ...(this.gate.singleOwner
        ? {
            googleSignIn: Boolean(auth.GOOGLE_OAUTH_CLIENT_ID && auth.GOOGLE_OAUTH_CLIENT_SECRET),
            // OS2.4: the sign-up page asks for the setup code (and hides Google) until the owner exists.
            setupCode: signupOpen && this.gate.setupCodeRequired,
          }
        : {}),
    };
  }
}
