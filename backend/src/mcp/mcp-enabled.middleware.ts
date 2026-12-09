import { Injectable, type NestMiddleware, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

/**
 * MCP-SERVER-PLAN MC2: the flag check ahead of every guard, so the session routes (consent, Connected apps) answer
 * 404 rather than 401 with the flag off, like the public ones.
 */
@Injectable()
export class McpEnabledMiddleware implements NestMiddleware {
  constructor(private readonly config: AppConfigService) {}

  use(_req: unknown, _res: unknown, next: () => void): void {
    if (!this.config.get('core').MCP_SERVER_ENABLED) {
      throw new NotFoundException();
    }
    next();
  }
}
