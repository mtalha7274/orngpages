import {
  ACCOUNT_FEATURE_IDS,
  ACCOUNT_FEATURES,
  type AccountFeature,
  AccountFeatureSchema,
} from '@repo/shared';
import {
  type AdminFeatureAccount,
  type AdminFeatureRow,
  AdminSetFeatureAccountRequestSchema,
  AdminSetFeatureEveryoneRequestSchema,
  type AdminSetFeatureEveryoneResponse,
} from '@repo/shared/admin';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createZodDto } from 'nestjs-zod';
import type { DataSource } from 'typeorm';
import { RunService } from '../agent/runs/run.service';
import { ProjectEntity, UserEntity } from '../database/entities';
import { AccountFeaturesService, featureKey } from '../features/account-features.service';
import { AI_NOT_SET_UP, BuilderChatPolicy } from '../platform/builder-chat.policy';
import { PlatformSettingsService } from '../platform/platform-settings.service';
import { AdminAuditService } from './admin-audit.service';
import type { AdminRequest } from './admin.guard';
import { AdminRoute, ClientIp } from './admin-route.decorator';
import { EditionInfo } from '../edition/ports';

class AdminSetFeatureEveryoneRequestDto extends createZodDto(
  AdminSetFeatureEveryoneRequestSchema,
) {}
class AdminSetFeatureAccountRequestDto extends createZodDto(AdminSetFeatureAccountRequestSchema) {}

/** The most accounts a list shows (a list is for exceptions; it isn't meant to hold everyone). */
const LIST_MAX = 500;

function parseFeature(id: string): AccountFeature {
  const parsed = AccountFeatureSchema.safeParse(id);
  if (!parsed.success) throw new NotFoundException();
  return parsed.data;
}

/**
 * Admin features (you, 2026-12-07): every feature's switch for everyone and its two account lists, set here and only
 * here (the user page no longer has feature switches). Every change is audited. The AI chat going off for everyone
 * also cancels runs still waiting (MF1.6), as its own switch did.
 */
@AdminRoute()
@Controller('admin/features')
export class AdminFeaturesController {
  private readonly logger = new Logger(AdminFeaturesController.name);

  constructor(
    private readonly features: AccountFeaturesService,
    private readonly settings: PlatformSettingsService,
    private readonly runs: RunService,
    private readonly audit: AdminAuditService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly edition: EditionInfo,
    private readonly chatPolicy: BuilderChatPolicy,
  ) {}

  @Get()
  list(): Promise<AdminFeatureRow[]> {
    // OPEN-SOURCE-PLAN OS1.3: a self-hosted admin lists only the features its install has.
    const ids = ACCOUNT_FEATURE_IDS.filter(
      (id) => this.edition.name === 'cloud' || !('hostedOnly' in ACCOUNT_FEATURES[id]),
    );
    return Promise.all(ids.map((id) => this.row(id)));
  }

  @Put(':id/everyone')
  async setEveryone(
    @Param('id') id: string,
    @Body() body: AdminSetFeatureEveryoneRequestDto,
    @Req() req: AdminRequest,
    @ClientIp() ip: string | null,
  ): Promise<AdminSetFeatureEveryoneResponse> {
    const feature = parseFeature(id);
    // YOUR-AI-PLAN YA6.2: the chat runs on our model calls, so it can't be on for everyone without an AI key.
    if (feature === 'builderChat' && body.enabled && !this.chatPolicy.aiReady()) {
      throw new ConflictException({
        code: AI_NOT_SET_UP,
        message: 'The AI chat needs an AI key. Add one on the Keys page (AI_API_KEY) first.',
      });
    }
    const before = await this.features.setEveryone(feature, body.enabled, req.admin?.email ?? null);
    const cancelledRuns =
      feature === 'builderChat' && before && !body.enabled ? await this.cancelWaitingRuns() : 0;
    await this.audit.record({
      action: 'platform.setting',
      targetType: 'platform',
      targetId: featureKey(feature),
      reason: body.reason,
      before: { enabled: before },
      after: { enabled: body.enabled, cancelledRuns },
      ip,
    });
    return { feature: await this.row(feature), cancelledRuns };
  }

  @Put(':id/accounts')
  @HttpCode(200)
  async setAccount(
    @Param('id') id: string,
    @Body() body: AdminSetFeatureAccountRequestDto,
    @Req() req: AdminRequest,
    @ClientIp() ip: string | null,
  ): Promise<AdminFeatureRow> {
    const feature = parseFeature(id);
    const user = await this.dataSource.getRepository(UserEntity).findOne({
      // An email can have an account on each product; features are the builder's (2026-12-22: the other one was picked).
      where: { email: body.email.trim().toLowerCase(), product: 'pages' },
      select: { id: true, features: true, featuresOff: true },
    });
    if (!user) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'No account has that email.',
      });
    }
    const changed = await this.features.setAccount(user.id, feature, body.list, body.enabled);
    if (changed) {
      const after = await this.dataSource.getRepository(UserEntity).findOneOrFail({
        where: { id: user.id },
        select: { id: true, features: true, featuresOff: true },
      });
      await this.audit.record({
        action: body.enabled ? 'feature.enable' : 'feature.disable',
        targetType: 'user',
        targetId: user.id,
        reason: `${feature}: ${body.enabled ? 'added to' : 'taken off'} the ${body.list} list by ${req.admin?.email ?? 'admin'}`,
        before: { features: user.features, featuresOff: user.featuresOff },
        after: { features: after.features, featuresOff: after.featuresOff },
        ip,
      });
    }
    return this.row(feature);
  }

  private async row(feature: AccountFeature): Promise<AdminFeatureRow> {
    const [everyone, setting, on, off] = await Promise.all([
      this.settings.get(featureKey(feature)),
      this.settings.row(featureKey(feature)),
      this.accounts('features', feature),
      this.accounts('featuresOff', feature),
    ]);
    return {
      id: feature,
      name: ACCOUNT_FEATURES[feature].name,
      description: ACCOUNT_FEATURES[feature].description,
      everyone,
      updatedAt: setting?.updatedAt.toISOString() ?? null,
      on,
      off,
    };
  }

  private accounts(
    column: 'features' | 'featuresOff',
    feature: AccountFeature,
  ): Promise<AdminFeatureAccount[]> {
    return this.dataSource.query<AdminFeatureAccount[]>(
      `SELECT id, email, name FROM users WHERE product = 'pages' AND "${column}" @> ARRAY[$1]::text[] ORDER BY email LIMIT ${LIST_MAX}`,
      [feature],
    );
  }

  /**
   * MF1.6: the chat goes off for everyone. A turn already running finishes; runs still waiting (queued, or for the
   * owner's answer) are cancelled through the chat's own paths, nothing charged. Accounts on its "on" list keep it.
   */
  private async cancelWaitingRuns(): Promise<number> {
    const waiting = await this.dataSource.query<
      { id: string; projectId: string; status: 'QUEUED' | 'AWAITING_APPROVAL' }[]
    >(
      `SELECT r.id, r."projectId", r.status FROM agent_runs r
         JOIN projects p ON p.id = r."projectId"
         JOIN users u ON u.id = p."userId"
        WHERE r.status IN ('QUEUED', 'AWAITING_APPROVAL')
          AND NOT (u.features @> ARRAY['builderChat'])`,
    );
    let cancelled = 0;
    for (const run of waiting) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- one at a time: each publishes to its owner's open chat
        const project = await this.dataSource
          .getRepository(ProjectEntity)
          .findOneByOrFail({ id: run.projectId });
        // oxlint-disable-next-line no-await-in-loop -- as above
        await (run.status === 'QUEUED'
          ? this.runs.cancelQueued(project, run.id, null)
          : this.runs.abort(project, run.id, null));
        cancelled += 1;
      } catch (error) {
        // Started meanwhile: it finishes like any running turn.
        this.logger.warn(`platform.builder_chat.cancel_skipped runId=${run.id} ${String(error)}`);
      }
    }
    return cancelled;
  }
}
