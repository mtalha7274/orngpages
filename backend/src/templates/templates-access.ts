import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import { TokenService } from '../auth/token.service';
import { BuilderChatPolicy } from '../platform/builder-chat.policy';

/**
 * MCP-FIRST-PLAN MF2.2 (MF0.5): the owner template gallery follows the builder's AI chat. While the chat is off, the
 * gallery, its previews and starting a site from a template answer 404, except for accounts that keep the chat. The
 * admin's Templates page is separate and keeps working.
 */
@Injectable()
export class TemplatesAccess implements CanActivate {
  constructor(
    private readonly policy: BuilderChatPolicy,
    private readonly tokens: TokenService,
  ) {}

  /** The public gallery: everyone while the chat is on; else only a signed-in account that keeps it. */
  async forRequest(request: Request): Promise<boolean> {
    if (await this.policy.siteWide()) return true;
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) return false;
    let userId: string;
    try {
      userId = this.tokens.verifyAccessToken(header.slice('Bearer '.length)).sub;
    } catch {
      return false;
    }
    return this.policy.enabledForUserId(userId);
  }

  forUser(userId: string): Promise<boolean> {
    return this.policy.enabledForUserId(userId);
  }

  /** As a guard, before the body is read: a signed-in route asks for its account, a public one reads the token. */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: { id: string } }>();
    const allowed = request.user
      ? await this.forUser(request.user.id)
      : await this.forRequest(request);
    if (!allowed) throw new NotFoundException();
    return true;
  }
}
