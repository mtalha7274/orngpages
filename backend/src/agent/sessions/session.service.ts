import type { AgentSession } from '@repo/shared/agent';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type FindOptionsWhere, In, IsNull, Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { AgentRunEntity, AgentSessionEntity, type ProjectEntity } from '../../database/entities';
import type { ProjectGrant } from '../../edition/ports';
import { EventBus } from '../../events/event-bus.service';
import { MessageStore } from '../messages/message-store';

export const NEW_CHAT_TITLE = 'New chat';

/** Who is asking for chats: a person's grant on the project (TEAMS-PLAN TM0.6), or null for the system (the worker,
 * MCP's bridge), which reaches every chat. */
export type SessionViewer = Pick<ProjectGrant, 'userId' | 'owner'> | null;

/** TEAMS-PLAN TM0.6: each person sees their own chats. The owner's are theirs plus every chat from before chats had a
 * person (`actorUserId` null); someone the project is shared with sees only the ones they started. */
function ownChats(
  viewer: SessionViewer,
  where: FindOptionsWhere<AgentSessionEntity>,
): FindOptionsWhere<AgentSessionEntity>[] {
  if (!viewer) return [where];
  return viewer.owner
    ? [
        { ...where, actorUserId: IsNull() },
        { ...where, actorUserId: viewer.userId },
      ]
    : [{ ...where, actorUserId: viewer.userId }];
}

/** Where a chat's live updates go: the person who started it, else the owner. */
export function sessionAudience(session: Pick<AgentSessionEntity, 'userId' | 'actorUserId'>) {
  return session.actorUserId ?? session.userId;
}

/** Chats ("windows") per project (AGENT-PLAN §2.1, A7.1). */
@Injectable()
export class SessionService {
  constructor(
    @InjectRepository(AgentSessionEntity)
    private readonly sessions: Repository<AgentSessionEntity>,
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly messages: MessageStore,
    private readonly events: EventBus,
  ) {}

  async list(
    projectId: string,
    status: 'active' | 'archived' | 'all',
    viewer: SessionViewer,
  ): Promise<AgentSession[]> {
    const rows = await this.sessions.find({
      where: ownChats(viewer, {
        projectId,
        ...(status === 'all' ? {} : { status: status === 'active' ? 'ACTIVE' : 'ARCHIVED' }),
      }),
      order: { lastActivityAt: 'DESC' },
      take: 200,
    });
    return this.toDtos(rows);
  }

  async require(
    projectId: string,
    sessionId: string,
    viewer: SessionViewer,
  ): Promise<AgentSessionEntity> {
    const session = await this.sessions.findOne({
      where: ownChats(viewer, { id: sessionId, projectId }),
    });
    if (!session) {
      throw new NotFoundException({
        code: 'SESSION_NOT_FOUND',
        message: 'That chat no longer exists.',
      });
    }
    return session;
  }

  async get(projectId: string, sessionId: string, viewer: SessionViewer): Promise<AgentSession> {
    const [dto] = await this.toDtos([await this.require(projectId, sessionId, viewer)]);
    return dto!;
  }

  /** `actorUserId`: the person starting it (TEAMS-PLAN TM0.6); null for the owner's tools. */
  async create(
    project: ProjectEntity,
    title?: string,
    actorUserId: string | null = null,
  ): Promise<AgentSession> {
    const row = await this.sessions.save(
      this.sessions.create({
        id: uuidv7(),
        projectId: project.id,
        userId: project.userId,
        actorUserId,
        title: title ?? NEW_CHAT_TITLE,
        titleSource: title ? 'OWNER' : 'AUTO',
        status: 'ACTIVE',
        lastActivityAt: new Date(),
      }),
    );
    await this.notify(sessionAudience(row), project.id, row.id);
    const [dto] = await this.toDtos([row]);
    return dto!;
  }

  async update(
    project: ProjectEntity,
    sessionId: string,
    patch: { title?: string; archived?: boolean },
    viewer: SessionViewer,
  ): Promise<AgentSession> {
    const session = await this.require(project.id, sessionId, viewer);
    await this.sessions.update(session.id, {
      ...(patch.title !== undefined ? { title: patch.title, titleSource: 'OWNER' as const } : {}),
      ...(patch.archived !== undefined
        ? { status: patch.archived ? ('ARCHIVED' as const) : ('ACTIVE' as const) }
        : {}),
    });
    await this.notify(sessionAudience(session), project.id, session.id);
    return this.get(project.id, session.id, viewer);
  }

  /** Sets an auto-generated title, unless the owner has renamed the chat in the meantime. */
  async setAutoTitle(session: AgentSessionEntity, title: string): Promise<void> {
    const result = await this.sessions.update({ id: session.id, titleSource: 'AUTO' }, { title });
    if (result.affected) {
      await this.notify(sessionAudience(session), session.projectId, session.id);
    }
  }

  /** The chat new activity lands in when none is named: the most recently active one, or a fresh one. */
  async ensureDefault(project: ProjectEntity): Promise<AgentSessionEntity> {
    const existing = await this.sessions.findOne({
      where: ownChats(
        { userId: project.userId, owner: true },
        { projectId: project.id, status: 'ACTIVE' },
      ),
      order: { lastActivityAt: 'DESC' },
    });
    if (existing) {
      return existing;
    }
    return this.sessions.save(
      this.sessions.create({
        id: uuidv7(),
        projectId: project.id,
        userId: project.userId,
        title: NEW_CHAT_TITLE,
        titleSource: 'AUTO',
        status: 'ACTIVE',
        lastActivityAt: new Date(),
      }),
    );
  }

  async touch(sessionId: string): Promise<void> {
    await this.sessions.update(sessionId, { lastActivityAt: new Date(), status: 'ACTIVE' });
  }

  async recordContextTokens(sessionId: string, tokens: number): Promise<void> {
    await this.sessions.update(sessionId, { lastContextTokens: tokens });
  }

  async notify(userId: string, projectId: string, sessionId: string): Promise<void> {
    await this.events.publish(userId, { type: 'agent.session.updated', projectId, sessionId });
  }

  private async toDtos(rows: AgentSessionEntity[]): Promise<AgentSession[]> {
    if (rows.length === 0) {
      return [];
    }
    const live = await this.runs.find({
      where: {
        sessionId: In(rows.map((row) => row.id)),
        status: In(['QUEUED', 'RUNNING', 'AWAITING_APPROVAL']),
      },
      select: { sessionId: true, status: true },
    });
    return rows.map((row) => ({
      id: row.id,
      projectId: row.projectId,
      title: row.title,
      status: row.status,
      lastActivityAt: row.lastActivityAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      hasRunning: live.some(
        (run) =>
          run.sessionId === row.id &&
          (run.status === 'RUNNING' || run.status === 'AWAITING_APPROVAL'),
      ),
      hasQueued: live.some((run) => run.sessionId === row.id && run.status === 'QUEUED'),
    }));
  }
}
