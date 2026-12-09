import {
  changePicturesPrefix,
  ProjectLogService,
  projectLogCounterKey,
} from '../project-log/project-log.service';
import { StorageService } from '../storage/storage.service';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type ProjectSettings, type ProjectTransfer, type TransferInvitation } from '@repo/shared';
import { storeIncluded } from '@repo/shared/app';
import { DataSource, In, IsNull, MoreThan, type EntityManager } from 'typeorm';
import type Redis from 'ioredis';
import { AiKeysService } from '../app-ai/ai-keys.service';
import { DataLinkService, type EndedLink } from '../apps/data-link/data-link.service';
import { queueOrngBotKeyRevokes } from '../integrations/orngbot/key-revocation';
import { OrngBotIntegrationService } from '../integrations/orngbot/orngbot-integration.service';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AppConfigService } from '../config/app-config.service';
import { evaluateSubscription } from '../plans/entitlement.service';
import { limitsFor } from '../plans/plan-limits';
import {
  AgentRunEntity,
  AgentSessionEntity,
  DeploymentEntity,
  NotificationEntity,
  ProjectEntity,
  ProjectTransferEntity,
  SubscriptionEntity,
  UserEntity,
} from '../database/entities';
import { EventBus } from '../events/event-bus.service';
import type { MailTransport } from '../mail/mail-transport';
import { MAIL_TRANSPORT } from '../mail/mail.tokens';
import { sendMailSafely } from '../mail/send-safely';
import { transferCompleteEmail, transferInvitationEmail } from '../mail/templates/transfer-emails';
import { REDIS_CLIENT } from '../redis/redis.module';
import { SITE_CACHE_INVALIDATE_CHANNEL } from '../publishing/deployments.service';
import { projectCap } from '../plans/owner-plan';

const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOLDOWN_MS = 60_000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
function conflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}

@Injectable()
export class ProjectTransfersService {
  private readonly logger = new Logger(ProjectTransfersService.name);
  constructor(
    @InjectDataSource() private readonly source: DataSource,
    private readonly config: AppConfigService,
    private readonly events: EventBus,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    // SHARED-DATA-PLAN SD1.3: absent where links can't be shown (it ends them either way, in the transaction).
    @Optional() private readonly dataLinks?: DataLinkService,
    @Optional() private readonly storage?: StorageService,
    // ORNGBOT-CONNECT-PLAN OC2.10: the sender's OrngBot key is given back once the move commits.
    @Optional() @InjectQueue(QUEUE_NAMES.integrations) private readonly integrationsQueue?: Queue,
  ) {}

  private summary(row: ProjectTransferEntity): ProjectTransfer {
    return {
      id: row.id,
      recipientEmail: row.recipientEmail,
      expiresAt: row.expiresAt.toISOString(),
      sentAt: row.sentAt?.toISOString() ?? null,
      lastAttemptAt: row.lastAttemptAt.toISOString(),
      delivery: row.sentAt ? 'sent' : 'failed',
    };
  }

  private pending(projectId: string) {
    return this.source
      .getRepository(ProjectTransferEntity)
      .findOne({ where: { projectId, closedAt: IsNull(), expiresAt: MoreThan(new Date()) } });
  }

  async settings(project: ProjectEntity): Promise<ProjectSettings> {
    const owner = await this.source
      .getRepository(UserEntity)
      .findOneByOrFail({ id: project.userId });
    return { owner: { name: owner.name, email: owner.email }, transfer: await this.get(project) };
  }

  async get(project: ProjectEntity): Promise<ProjectTransfer | null> {
    const pending = await this.pending(project.id);
    return pending?.senderId === project.userId ? this.summary(pending) : null;
  }

  async send(project: ProjectEntity, email?: string): Promise<ProjectTransfer> {
    const token = randomBytes(32).toString('base64url');
    const owner = await this.source
      .getRepository(UserEntity)
      .findOneByOrFail({ id: project.userId });
    const row = await this.source.transaction(async (manager) => {
      const fresh = await manager.findOne(ProjectEntity, {
        where: { id: project.id, userId: owner.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!fresh) throw new NotFoundException();
      if (
        owner.suspendedAt ||
        !owner.emailVerifiedAt ||
        ['TAKEDOWN', 'SUSPENDED'].includes(fresh.unpublishReason ?? '')
      )
        conflict('TRANSFER_BLOCKED', 'This project cannot be transferred right now.');
      let pending = await manager.findOne(ProjectTransferEntity, {
        where: { projectId: project.id, closedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (pending && pending.expiresAt.getTime() <= Date.now()) {
        pending.closedAt = new Date();
        await manager.save(pending);
        pending = null;
      }
      if (pending && email)
        conflict('TRANSFER_PENDING', 'Cancel the existing invitation before sending another.');
      if (!pending && !email)
        throw new GoneException('This invitation has expired. Send a new invitation.');
      if (pending && Date.now() - pending.lastAttemptAt.getTime() < COOLDOWN_MS)
        conflict('TRANSFER_COOLDOWN', 'Wait 60 seconds between invitation attempts.');
      const recipientEmail = email?.trim().toLowerCase() ?? pending!.recipientEmail;
      if (recipientEmail === owner.email.toLowerCase())
        conflict('TRANSFER_SELF', 'Choose another account to receive this project.');
      const attempt = new Date();
      const next =
        pending ??
        manager.create(ProjectTransferEntity, {
          projectId: project.id,
          senderId: owner.id,
          recipientEmail,
          closedAt: null,
          acceptedBy: null,
        });
      Object.assign(next, {
        tokenHash: hash(token),
        lastAttemptAt: attempt,
        expiresAt: new Date(attempt.getTime() + TTL_MS),
        sentAt: null,
      });
      return manager.save(next);
    });
    try {
      const url = new URL(`/transfers/${token}`, this.config.get('core').APP_URL).toString();
      await this.mail.send({
        to: row.recipientEmail,
        subject: 'Project ownership invitation',
        ...transferInvitationEmail(project.name, owner.email, url),
      });
      row.sentAt = new Date();
      await this.source
        .getRepository(ProjectTransferEntity)
        .update(
          { id: row.id, tokenHash: row.tokenHash, closedAt: IsNull() },
          { sentAt: row.sentAt },
        );
    } catch {
      // The raw token is deliberately not stored; retry rotates it and sends another email.
      this.logger.warn(`project.transfer.email_failed transferId=${row.id}`);
    }
    return this.summary(row);
  }

  async cancel(project: ProjectEntity): Promise<void> {
    await this.source
      .getRepository(ProjectTransferEntity)
      .update(
        { projectId: project.id, senderId: project.userId, closedAt: IsNull() },
        { closedAt: new Date() },
      );
  }

  private async invitation(token: string, userId: string, manager = this.source.manager) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new NotFoundException();
    const row = await manager.findOneBy(ProjectTransferEntity, { tokenHash: hash(token) });
    const user = await manager.findOneBy(UserEntity, { id: userId });
    if (
      !row ||
      !user ||
      !user.emailVerifiedAt ||
      user.suspendedAt ||
      user.email.toLowerCase() !== row.recipientEmail.toLowerCase()
    )
      throw new NotFoundException();
    return { row, user };
  }

  private assertPending(row: ProjectTransferEntity) {
    if (row.closedAt || row.expiresAt.getTime() <= Date.now())
      throw new GoneException({
        code: 'TRANSFER_GONE',
        message: 'This invitation has expired or is no longer available.',
      });
  }

  async inspect(token: string, userId: string): Promise<TransferInvitation> {
    const { row } = await this.invitation(token, userId);
    this.assertPending(row);
    const project = await this.source
      .getRepository(ProjectEntity)
      .findOneBy({ id: row.projectId, userId: row.senderId });
    const sender = await this.source.getRepository(UserEntity).findOneBy({ id: row.senderId });
    if (!project || !sender || sender.suspendedAt)
      throw new GoneException('This invitation is no longer available.');
    return {
      projectId: project.id,
      projectName: project.name,
      senderName: sender.name,
      senderEmail: sender.email,
      recipientEmail: row.recipientEmail,
      expiresAt: row.expiresAt.toISOString(),
      published: project.status === 'PUBLISHED',
    };
  }

  private async eligibility(manager: EntityManager, project: ProjectEntity, recipient: UserEntity) {
    const count = await manager.countBy(ProjectEntity, { userId: recipient.id });
    const cap = await projectCap(manager, this.config, recipient.id);
    if (cap !== null && count >= cap)
      conflict(
        'PROJECT_LIMIT_REACHED',
        'Your account has reached its project limit. Remove a project before accepting.',
      );
    if (project.status !== 'PUBLISHED') return;
    if (!this.config.get('billing').BILLING_ENABLED) return;
    const subscription = await manager.findOne(SubscriptionEntity, {
      where: { userId: recipient.id, product: 'pages' },
      lock: { mode: 'pessimistic_write' },
    });
    const published = await manager.countBy(ProjectEntity, {
      userId: recipient.id,
      status: 'PUBLISHED',
    });
    // Always an additional live project, even though the incoming project is already PUBLISHED.
    if (
      !subscription ||
      !evaluateSubscription(subscription).allowed ||
      published >= limitsFor(subscription).liveSites
    )
      conflict(
        'TRANSFER_NEEDS_PLAN',
        'Your plan needs capacity for another live project before you can accept.',
      );
    const deployment = project.activeDeploymentId
      ? await manager.findOneBy(DeploymentEntity, { id: project.activeDeploymentId })
      : null;
    const hasStore = Boolean(deployment?.appDefinition?.schema?.collections.products);
    if (hasStore && !storeIncluded(subscription.plan))
      conflict(
        'TRANSFER_NEEDS_PLAN',
        'Your plan must support this project’s store before you can accept.',
      );
  }

  async accept(token: string, userId: string): Promise<{ projectId: string }> {
    const result = await this.source.transaction(async (manager) => {
      const { row, user } = await this.invitation(token, userId, manager);
      if (row.acceptedBy === userId) return { projectId: row.projectId, duplicate: true };
      this.assertPending(row);
      // Sender account writes include account deletion. Try rather than wait to avoid cross-account deadlocks.
      const [senderGate] = await manager.query(
        'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked',
        [`account-write:${row.senderId}`],
      );
      const [projectGate] = await manager.query(
        'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked',
        [`project-owner:${row.projectId}`],
      );
      if (!senderGate.locked || !projectGate.locked)
        conflict(
          'TRANSFER_BUSY',
          'The project is busy. Try accepting again once its current work finishes.',
        );
      const project = await manager.findOne(ProjectEntity, {
        where: { id: row.projectId, userId: row.senderId },
        lock: { mode: 'pessimistic_write' },
      });
      const lockedRow = await manager.findOne(ProjectTransferEntity, {
        where: { id: row.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedRow || lockedRow.tokenHash !== hash(token))
        throw new GoneException('This invitation was replaced.');
      if (lockedRow.acceptedBy === userId) return { projectId: row.projectId, duplicate: true };
      this.assertPending(lockedRow);
      const sender = await manager.findOneBy(UserEntity, { id: row.senderId });
      if (
        !project ||
        !sender ||
        sender.suspendedAt ||
        !sender.emailVerifiedAt ||
        ['TAKEDOWN', 'SUSPENDED'].includes(project.unpublishReason ?? '')
      )
        conflict('TRANSFER_BLOCKED', 'This project cannot be transferred right now.');
      const recipient = await manager.findOne(UserEntity, {
        where: { id: user.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!recipient || recipient.suspendedAt || !recipient.emailVerifiedAt)
        throw new NotFoundException();
      // Account admission prevents new recipient requests. Existing worker jobs must also settle before
      // counting capacity, otherwise another project could go live immediately after this check.
      const recipientProjects = await manager.find(ProjectEntity, {
        where: { userId },
        select: { id: true },
      });
      const projectIds = [project.id, ...recipientProjects.map((entry) => entry.id)];
      if (
        (await manager.exists(AgentRunEntity, {
          where: {
            projectId: In(projectIds),
            status: In(['QUEUED', 'RUNNING', 'AWAITING_APPROVAL']),
          },
        })) ||
        (await manager.exists(DeploymentEntity, {
          where: { projectId: In(projectIds), status: In(['QUEUED', 'BUILDING']) },
        }))
      )
        conflict(
          'TRANSFER_BUSY',
          'Finish or stop pending AI work and publishing on the incoming project and your account before accepting.',
        );
      await this.eligibility(manager, project, recipient);
      await manager.update(ProjectEntity, project.id, {
        userId,
        ...(project.unpublishReason === 'SUBSCRIPTION_ENDED' ? { unpublishReason: 'OWNER' } : {}),
      });
      await manager.update(AgentSessionEntity, { projectId: project.id }, { userId });
      // ORNGBOT-APP-PLAN BA7.5: the sender's bot stays with the sender; their key is given back after the commit.
      const orngbotKeys = await OrngBotIntegrationService.dropInTx(manager, project.id);
      // AI-KEYS-PLAN AK2.5: the old owner's secret AI keys stop; the new owner pays only for what they make.
      await AiKeysService.onTransferInTx(manager, project.id);
      // MCP-FIRST-PLAN MF0.11: only the latest handoff note moves; the old owner's apps lose the project.
      await ProjectLogService.onTransferInTx(manager, project.id);
      // SHARED-DATA-PLAN SD0.3: data is shared within one account only, so a move ends the project's links.
      const endedLinks = await DataLinkService.endLinksInTx(manager, project.id);
      await manager.delete(NotificationEntity, { userId: row.senderId, projectId: project.id });
      const oldSubscription = await manager.findOneBy(SubscriptionEntity, {
        userId: row.senderId,
        product: 'pages',
      });
      if (oldSubscription?.pendingKeepProjectIds?.includes(project.id))
        await manager.update(SubscriptionEntity, oldSubscription.id, {
          pendingKeepProjectIds: oldSubscription.pendingKeepProjectIds.filter(
            (id) => id !== project.id,
          ),
        });
      await manager.update(ProjectTransferEntity, row.id, {
        closedAt: new Date(),
        acceptedBy: userId,
      });
      // TODO Phase 2: keep the sender as a collaborator (teams), or retain a copy (duplicate project).
      return {
        projectId: project.id,
        duplicate: false,
        project,
        sender,
        recipient,
        endedLinks,
        orngbotKeys,
      };
    });
    if (!result.duplicate && result.project && result.sender && result.recipient) {
      const { project, sender, recipient } = result;
      const event = {
        type: 'project.ownership.changed' as const,
        projectId: project.id,
        previousOwnerId: sender.id,
        ownerId: recipient.id,
      };
      const hosts = [
        `${project.slug}.${this.config.get('core').ROOT_DOMAIN}`,
        ...(project.customDomain ? [project.customDomain] : []),
      ];
      const effects = await Promise.allSettled([
        queueOrngBotKeyRevokes(this.integrationsQueue, result.orngbotKeys ?? []),
        this.redis.publish(SITE_CACHE_INVALIDATE_CHANNEL, JSON.stringify({ hosts })),
        this.redis.del(projectLogCounterKey(project.id)),
        // MCP-FIRST-PLAN MF11.7: the log's card pictures go with the log (only the note moves).
        this.storage?.deletePrefix('assets', changePicturesPrefix(project.id)),
        this.dataLinks?.announceEnded(
          result.endedLinks ?? ([] as EndedLink[]),
          'moved',
          project.id,
        ),
        this.events.publish(sender.id, event),
        this.events.publish(recipient.id, event),
        ...[sender.email, recipient.email].map((to) =>
          sendMailSafely(this.mail, {
            to,
            subject: 'Project ownership transferred',
            ...transferCompleteEmail(project.name, recipient.email),
          }),
        ),
      ]);
      if (effects.some((effect) => effect.status === 'rejected'))
        this.logger.warn(`project.transfer.notification_failed projectId=${project.id}`);
      this.logger.log(
        `project.transferred projectId=${project.id} from=${sender.id} to=${recipient.id}`,
      );
    }
    return { projectId: result.projectId };
  }
}
