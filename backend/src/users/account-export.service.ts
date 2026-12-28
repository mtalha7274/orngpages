import { supabaseDashboardUrl } from '@repo/shared/backend';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  AgentMessageEntity,
  NotificationEntity,
  PageSectionEntity,
  ProjectBackendEntity,
  ProjectEntity,
  SupabaseConnectionEntity,
  UserEntity,
  McpGrantEntity,
  McpGrantProjectEntity,
} from '../database/entities';

export interface AccountExport {
  exportedAt: string;
  account: {
    id: string;
    email: string;
    name: string | null;
    createdAt: string;
  };
  projects: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    customDomain: string | null;
    createdAt: string;
    /** EXTERNAL-BACKEND-PLAN EB6.5: the app's own data is there, not in this file. */
    supabase?: { project: string; url: string };
    sections: Array<{
      id: string;
      type: string;
      variant: string;
      order: number;
      isVisible: boolean;
      content: unknown;
    }>;
    chatMessages: Array<{
      id: string;
      role: string;
      content: string;
      /** CHAT-ATTACHMENTS-PLAN FA4.4: text files the owner attached to the message, with their text. */
      attachedFiles: Array<{ id: string; name: string; mediaType: string; text: string }>;
      createdAt: string;
    }>;
    /** Messages from the project's contact forms (each one's notification holds it). */
    formMessages: Array<{
      id: string;
      name: string | null;
      email: string | null;
      phone: string | null;
      message: string | null;
      receivedAt: string;
    }>;
  }>;
  /** Supabase organizations the owner approved (never tokens). Only present when there are any. */
  supabaseAccounts?: Array<{ organization: string; connectedAt: string }>;
  /** MCP-SERVER-PLAN 7: the AI tools connected over MCP (never tokens). Only present when there are any. */
  connectedApps?: Array<{
    app: string;
    permissions: string[];
    allProjects: boolean;
    projectIds: string[];
    connectedAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
  }>;
}

/** `GET /me/export` (B14.1.6): a full, unredacted JSON export of everything the account owns, for a data
 * access request. Unlike the bell notifications API, this is meant to be
 * downloaded and read outside the product, so it isn't paginated or trimmed. */
@Injectable()
export class AccountExportService {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(PageSectionEntity) private readonly sections: Repository<PageSectionEntity>,
    @InjectRepository(AgentMessageEntity)
    private readonly chatMessages: Repository<AgentMessageEntity>,
    @InjectRepository(NotificationEntity)
    private readonly notifications: Repository<NotificationEntity>,
    @InjectRepository(McpGrantEntity) private readonly mcpGrants: Repository<McpGrantEntity>,
  ) {}

  async export(userId: string): Promise<AccountExport> {
    const user = await this.users.findOneOrFail({ where: { id: userId } });
    const account = {
      exportedAt: new Date().toISOString(),
      account: {
        id: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.createdAt.toISOString(),
      },
    };
    // Only an OrngPages account has projects, Supabase accounts and connected apps.
    if (user.product !== 'pages') return { ...account, projects: [] };
    const projectRows = await this.projects.find({
      where: { userId },
      order: { createdAt: 'ASC' },
    });

    const { manager } = this.projects;
    const [backends, supabaseAccounts] = await Promise.all([
      manager.find(ProjectBackendEntity, {
        where: { projectId: In(projectRows.map((project) => project.id)) },
      }),
      manager.find(SupabaseConnectionEntity, {
        where: { userId },
        order: { createdAt: 'ASC' },
      }),
    ]);

    const projects = await Promise.all(
      projectRows.map(async (project) => {
        const [sectionRows, messageRows, formRows] = await Promise.all([
          this.sections.find({ where: { projectId: project.id }, order: { order: 'ASC' } }),
          // FA4.4: the attached files' text isn't loaded with a message by default.
          this.chatMessages
            .createQueryBuilder('message')
            .addSelect('message.textFiles')
            .where('message.projectId = :projectId', { projectId: project.id })
            .orderBy('message.createdAt', 'ASC')
            .getMany(),
          this.notifications.find({
            where: { projectId: project.id, type: 'NEW_LEAD' },
            order: { createdAt: 'ASC' },
          }),
        ]);
        const backend = backends.find((row) => row.projectId === project.id);
        return {
          id: project.id,
          name: project.name,
          slug: project.slug,
          status: project.status,
          customDomain: project.customDomain,
          createdAt: project.createdAt.toISOString(),
          supabase: backend && {
            project: backend.name,
            url: supabaseDashboardUrl(backend.ref),
          },
          sections: sectionRows.map((section) => ({
            id: section.id,
            type: section.type,
            variant: section.variant,
            order: section.order,
            isVisible: section.isVisible,
            content: section.content,
          })),
          chatMessages: messageRows.map((message) => ({
            id: message.id,
            role: message.role,
            content: (message.parts as { type: string; text?: string }[])
              .filter((part) => part.type === 'text')
              .map((part) => part.text ?? '')
              .join('\n'),
            attachedFiles: (
              (message.textFiles ?? []) as {
                id: string;
                name: string;
                mediaType: string;
                text: string;
              }[]
            ).map((file) => ({
              id: file.id,
              name: file.name,
              mediaType: file.mediaType,
              text: file.text,
            })),
            createdAt: message.createdAt.toISOString(),
          })),
          formMessages: formRows.map((row) => {
            const payload = (row.payload ?? {}) as Record<string, unknown>;
            const text = (key: string) => (typeof payload[key] === 'string' ? payload[key] : null);
            return {
              id: row.id,
              name: text('name'),
              email: text('email'),
              phone: text('phone'),
              message: text('message'),
              receivedAt: row.createdAt.toISOString(),
            };
          }),
        };
      }),
    );

    const connectedApps = await this.connectedApps(user.id);
    return {
      ...account,
      projects,
      ...(supabaseAccounts.length > 0
        ? {
            supabaseAccounts: supabaseAccounts.map((row) => ({
              organization: row.organizationName,
              connectedAt: row.createdAt.toISOString(),
            })),
          }
        : {}),
      ...(connectedApps.length > 0 ? { connectedApps } : {}),
    };
  }

  private async connectedApps(
    userId: string,
  ): Promise<NonNullable<AccountExport['connectedApps']>> {
    const grants = await this.mcpGrants.find({
      where: { userId },
      relations: { client: true },
      order: { createdAt: 'ASC' },
    });
    if (grants.length === 0) return [];
    const links = await this.mcpGrants.manager.getRepository(McpGrantProjectEntity).find({
      where: { grantId: In(grants.map((grant) => grant.id)) },
    });
    return grants.map((grant) => ({
      app: grant.client.name,
      permissions: grant.scopes,
      allProjects: grant.allProjects,
      projectIds: links.filter((link) => link.grantId === grant.id).map((link) => link.projectId),
      connectedAt: grant.createdAt.toISOString(),
      lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
      revokedAt: grant.revokedAt?.toISOString() ?? null,
    }));
  }
}
