import { type CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

/** MCP-SERVER-PLAN MC2: with `MCP_SERVER_ENABLED=false` every MCP, OAuth and Connected apps route answers 404. */
@Injectable()
export class McpEnabledGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(): boolean {
    if (!this.config.get('core').MCP_SERVER_ENABLED) {
      throw new NotFoundException();
    }
    return true;
  }
}
