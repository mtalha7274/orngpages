import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { EventBus } from '../events/event-bus.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { McpToolError } from './server/mcp-error';

/** How long an outside app keeps the project after its last write (MCP-SERVER-PLAN 6.3). */
export const LEASE_MS = 2 * 60_000;

export interface McpLease {
  grantId: string;
  clientName: string;
  /** When it runs out, ms since epoch. */
  until: number;
}

/**
 * MCP-SERVER-PLAN 6.3: one writer at a time. An outside app's write takes (or renews) a short lease on the project; a
 * second connection, or our own agent (MC9), sees who holds it. The owner can take over, which ends the lease and
 * refuses that app's next write.
 */
@Injectable()
export class McpLeaseService {
  private readonly logger = new Logger(McpLeaseService.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly events: EventBus,
  ) {}

  /** `ownerId`: the project's owner, whose open screens hear that an app took the project (MF5). */
  async acquire(
    projectId: string,
    grantId: string,
    clientName: string,
    ownerId: string,
  ): Promise<void> {
    if (await this.redis.exists(this.takenKey(projectId, grantId))) {
      throw new McpToolError(
        'PROJECT_BUSY',
        'The owner took over this project in the editor.',
        'Stop changing it and tell the owner; try again in a few minutes if they ask you to carry on.',
      );
    }
    const lease: McpLease = { grantId, clientName, until: Date.now() + LEASE_MS };
    const key = this.key(projectId);
    const taken = await this.redis.set(key, JSON.stringify(lease), 'PX', LEASE_MS, 'NX');
    if (taken === 'OK') {
      await this.announce(ownerId, projectId);
      return;
    }
    const holder = await this.holder(projectId);
    if (holder && holder.grantId !== grantId) {
      throw new McpToolError(
        'PROJECT_BUSY',
        `${holder.clientName} is changing this project right now.`,
        `Try again after ${new Date(holder.until).toISOString()}.`,
      );
    }
    await this.redis.set(key, JSON.stringify(lease), 'PX', LEASE_MS);
  }

  async holder(projectId: string): Promise<McpLease | null> {
    const raw = await this.redis.get(this.key(projectId));
    return raw ? (JSON.parse(raw) as McpLease) : null;
  }

  /** An app hands the project to our builder (MC10): its own lease ends, nobody else's. */
  async release(projectId: string, grantId: string, ownerId: string): Promise<void> {
    const holder = await this.holder(projectId);
    if (holder?.grantId !== grantId) return;
    await this.redis.del(this.key(projectId));
    await this.announce(ownerId, projectId);
  }

  /** The owner's Take over: the lease ends, and its app's next write is refused for a lease's length. */
  async takeOver(projectId: string, ownerId: string): Promise<McpLease | null> {
    const holder = await this.holder(projectId);
    if (!holder) return null;
    await this.redis
      .multi()
      .del(this.key(projectId))
      .set(this.takenKey(projectId, holder.grantId), '1', 'PX', LEASE_MS)
      .exec();
    await this.announce(ownerId, projectId);
    return holder;
  }

  /** MF5: the owner's banner (every tab) updates now, not at its next poll. Never fails the caller. */
  private async announce(ownerId: string, projectId: string): Promise<void> {
    try {
      await this.events.publishProject(
        { id: projectId, userId: ownerId },
        { type: 'mcp.lease.updated', projectId },
      );
    } catch (error) {
      this.logger.warn(
        `mcp.lease.event_failed projectId=${projectId} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private key(projectId: string): string {
    return `mcp:lease:${projectId}`;
  }

  private takenKey(projectId: string, grantId: string): string {
    return `mcp:taken-over:${projectId}:${grantId}`;
  }
}
