import type {
  AppChangeSet,
  AppCollectionSummary,
  AppOverview,
  ProjectSecret,
  RecordsPage,
  WriteRecordsResponse,
} from '@repo/shared/app';
import {
  accessReportText,
  DEFAULT_SECRET_GROUP,
  MANAGED_SECRET_GROUP,
  MAX_PROJECT_SECRETS,
  PROJECT_SECRET_LABELS,
  runAccessTests,
  SECRET_NAME_RE,
  SECRET_SHARED_ERROR,
  type SaveSecretResult,
} from '@repo/shared/app';
import { MessageStore } from '../agent/messages/message-store';
import { NoImpersonation } from '../auth/no-impersonation.decorator';
import { SupabaseSecretsService } from '../integrations/supabase/supabase-secrets.service';
import { isManagedSecret, SiteSecretsService } from '../secrets/site-secrets.service';
import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { CurrentGrant, CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { assertRight, NeedsRight, ProjectAccessGuard } from '../auth/project-access.guard';
import type { ProjectGrant } from '../edition/ports';
import type { ProjectEntity } from '../database/entities';
import { AppRecordsError, AppRecordsService } from './app-records.service';
import { ORDERS_TABLE, OrdersTableService } from './store/orders-table';
import { storeCollections } from './store/store-core';
import {
  CreateRecordsRequestDto,
  DeleteRecordsRequestDto,
  RecordsQueryDto,
  SaveSecretRequestDto,
  UpdateRecordsRequestDto,
} from './dto';
import { ProjectLogService } from '../project-log/project-log.service';

/** Turns the records service's errors into the API's: 404 for what isn't there, 422 with the problems otherwise. */
async function mapErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppRecordsError) {
      if (error.code === 'NO_APP' || error.code === 'NO_COLLECTION' || error.code === 'NOT_FOUND') {
        throw new NotFoundException({ code: error.code, message: error.message });
      }
      throw new UnprocessableEntityException({
        code: error.code,
        message: error.message,
        details: { problems: error.problems },
      });
    }
    throw error;
  }
}

/**
 * DYNAMIC-SITES-PLAN DY2.5: the owner's records (Products in the dashboard). Behind `ProjectAccessGuard` (404 for anyone
 * else's site, in the IDOR table) and the `apps` flag. Writes go through `AppRecordsService`, like the AI's.
 */
/** The preview's test data (`?env=preview`), or the live app's. */
function dataEnv(env: string | undefined): 'live' | 'preview' {
  return env === 'preview' ? 'preview' : 'live';
}

@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/app')
export class AppOwnerController {
  constructor(
    private readonly records: AppRecordsService,
    private readonly secrets: SiteSecretsService,
    private readonly messages: MessageStore,
    private readonly orders: OrdersTableService,
    private readonly log: ProjectLogService,
    private readonly backendSecrets: SupabaseSecretsService,
  ) {}

  /** The store's orders, shown as a Database table (unless the schema has an `orders` table of its own). */
  private async ordersTable(projectId: string, collection: string): Promise<boolean> {
    if (collection !== ORDERS_TABLE) return false;
    const schema = await this.records.schema(projectId);
    return Boolean(storeCollections(schema)) && !schema?.collections[ORDERS_TABLE];
  }

  /**
   * TEAMS-PLAN TM1 (§9 S2): live visitor data (sign-ups, bookings, orders, system tables) is the owner's customers'
   * and needs `customers`; the owner's own content (menu items, products) and the preview's test data need `edit`.
   */
  private async assertRecordsRight(
    grant: ProjectGrant,
    projectId: string,
    collection: string,
    env: 'live' | 'preview',
  ): Promise<void> {
    if (env === 'preview' || grant.rights.has('customers')) return;
    // TM8.3: decided from the saved and the published schema, so a member can't relabel the data to read it.
    if (await this.records.customerData(projectId, collection)) assertRight(grant, 'customers');
  }

  /** APP-INTENT-PLAN (Cloud → Secrets): the project's stored secrets, names and hints only. */
  @Get('secrets')
  @NeedsRight('secrets')
  async listSecrets(@CurrentProject() project: ProjectEntity): Promise<ProjectSecret[]> {
    return (await this.secrets.list(project.id)).map((secret) => {
      const managed = isManagedSecret(secret.name);
      return {
        name: secret.name,
        label: PROJECT_SECRET_LABELS[secret.name] ?? secret.name,
        group: managed ? MANAGED_SECRET_GROUP : (secret.group ?? DEFAULT_SECRET_GROUP),
        description: secret.description,
        hint: secret.hint,
        updatedAt: secret.updatedAt.toISOString(),
        managed,
      };
    });
  }

  /**
   * AD16: add an owner's own secret, or change its value, group or note. The value is encrypted and never returned
   * (not here, not to the AI). Managed names (Stripe's) are changed only through their connection.
   */
  @Put('secrets/:name')
  @NeedsRight('secrets')
  @NoImpersonation()
  async saveSecret(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('name') name: string,
    @Body() body: SaveSecretRequestDto,
  ): Promise<SaveSecretResult> {
    if (!SECRET_NAME_RE.test(name)) {
      throw new BadRequestException({
        code: 'INVALID_SECRET_NAME',
        message: 'Use capitals, digits and _, like MAILCHIMP_API_KEY.',
      });
    }
    const meta = {
      ...(body.group !== undefined ? { group: body.group } : {}),
      ...(body.description !== undefined ? { description: body.description || null } : {}),
    };
    const exists = await this.secrets.exists(project.id, name);
    let hint: string | null = null;
    let backend: SaveSecretResult['backend'] = null;
    if (body.value !== undefined) {
      if (!exists && (await this.secrets.count(project.id)) >= MAX_PROJECT_SECRETS) {
        throw new UnprocessableEntityException({
          code: 'TOO_MANY_SECRETS',
          message: `A project can hold up to ${MAX_PROJECT_SECRETS} secrets.`,
        });
      }
      this.secrets.assertAvailable();
      if (
        !exists &&
        !body.replaceShared &&
        (await this.backendSecrets.replacesAnothers(project, name))
      ) {
        throw new ConflictException({
          code: SECRET_SHARED_ERROR,
          message: `Another of your projects uses ${name} on the same Supabase project. Saving this one replaces it there too.`,
        });
      }
      hint = await this.secrets.set(project.id, name, body.value, `owner:${user.id}`, undefined, {
        group: meta.group ?? (exists ? undefined : DEFAULT_SECRET_GROUP),
        ...('description' in meta ? { description: meta.description } : {}),
      });
      backend = await this.backendSecrets.saved(project, name);
      // TEAMS-PLAN TM1.6 (S4): the name only, never the value.
      await this.log.memberChange(
        project,
        user.id,
        'secret',
        `${exists ? 'Replaced' : 'Added'} the secret ${name}`,
        { secret: name, action: exists ? 'replace' : 'add' },
      );
    } else if (!exists) {
      throw new BadRequestException({
        code: 'VALUE_REQUIRED',
        message: 'Add a value for the new secret.',
      });
    } else {
      await this.secrets.describe(project.id, name, meta);
    }
    if (body.sessionId && body.formId) {
      await this.messages.markFormAnswered(body.sessionId, body.formId, 'saved');
    }
    return { hint, backend };
  }

  /** AD16: an owner's own secret removed. */
  @Delete('secrets/:name')
  @NeedsRight('secrets')
  @HttpCode(204)
  @NoImpersonation()
  async deleteSecret(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('name') name: string,
  ): Promise<void> {
    if (!SECRET_NAME_RE.test(name)) {
      throw new NotFoundException();
    }
    await this.secrets.delete(project.id, [name], `owner:${user.id}`);
    await this.backendSecrets.deleted(project, name);
    await this.log.memberChange(project, user.id, 'secret', `Deleted the secret ${name}`, {
      secret: name,
      action: 'delete',
    });
  }

  @Get()
  @NeedsRight('view')
  async overview(
    @CurrentProject() project: ProjectEntity,
    @Query('env') envParam?: string,
  ): Promise<AppOverview> {
    const env = envParam === 'preview' ? 'preview' : 'live';
    const schema = await this.records.schema(project.id);
    if (!schema) {
      return {
        hasApp: false,
        collections: [],
        accessReport: null,
        currency: null,
        refreshFailedAt: null,
      };
    }
    const samples = await this.records.sampleCounts(project.id);
    const collections: AppCollectionSummary[] = await Promise.all(
      Object.entries(schema.collections).map(async ([name, collection]) => ({
        name,
        kind: collection.kind,
        label: collection.label,
        titleField: collection.titleField ?? null,
        fields: collection.fields as AppCollectionSummary['fields'],
        pagePath: collection.pages?.path ?? null,
        // Owner content is one set, shown in the preview too; visitor data is counted where it was made.
        count: (
          await this.records.list(project.id, name, {
            limit: 1,
            env: collection.kind === 'user-data' ? env : 'live',
          })
        ).total,
        samples: samples[name] ?? 0,
      })),
    );
    const orders = await this.orders.summary(project.id, schema, env);
    return {
      hasApp: true,
      collections: orders ? [...collections, orders] : collections,
      accessReport: accessReportText(runAccessTests(schema).report) || null,
      currency: (await this.records.settings(project.id))?.currency ?? 'USD',
      refreshFailedAt: project.dataRefreshFailedAt?.toISOString() ?? null,
    };
  }

  @Get('records/:collection')
  @NeedsRight('edit')
  async list(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @Param('collection') collection: string,
    @Query() query: RecordsQueryDto,
  ): Promise<RecordsPage> {
    await this.assertRecordsRight(grant, project.id, collection, query.env ?? 'live');
    if (await this.ordersTable(project.id, collection)) {
      return this.orders.list(project.id, {
        search: query.search,
        limit: query.limit,
        offset: query.offset,
        env: query.env ?? 'live',
      });
    }
    return mapErrors(() => this.records.list(project.id, collection, query));
  }

  @Post('records/:collection')
  @NeedsRight('edit')
  async create(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @CurrentUser() user: CurrentUserPayload,
    @Param('collection') collection: string,
    @Body() body: CreateRecordsRequestDto,
    @Query('env') env?: string,
  ): Promise<WriteRecordsResponse> {
    await this.assertRecordsRight(grant, project.id, collection, dataEnv(env));
    if (await this.ordersTable(project.id, collection)) {
      const [values] = body.records;
      return this.orders.create(project, values ?? {}, dataEnv(env));
    }
    return mapErrors(() =>
      this.records.create(
        project.id,
        project.userId,
        collection,
        body.records,
        { source: 'OWNER', userId: user.id },
        { env: dataEnv(env) },
      ),
    );
  }

  @Patch('records/:collection')
  @NeedsRight('edit')
  async update(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @CurrentUser() user: CurrentUserPayload,
    @Param('collection') collection: string,
    @Body() body: UpdateRecordsRequestDto,
    @Query('env') env?: string,
  ): Promise<WriteRecordsResponse> {
    await this.assertRecordsRight(grant, project.id, collection, dataEnv(env));
    if (await this.ordersTable(project.id, collection)) {
      return this.orders.update(project, body.changes, dataEnv(env));
    }
    return mapErrors(() =>
      this.records.update(
        project.id,
        collection,
        body.changes,
        { source: 'OWNER', userId: user.id },
        dataEnv(env),
      ),
    );
  }

  @Post('records/:collection/delete')
  @NeedsRight('edit')
  @HttpCode(200)
  async remove(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
    @CurrentUser() user: CurrentUserPayload,
    @Param('collection') collection: string,
    @Body() body: DeleteRecordsRequestDto,
    @Query('env') env?: string,
  ): Promise<WriteRecordsResponse> {
    await this.assertRecordsRight(grant, project.id, collection, dataEnv(env));
    if (await this.ordersTable(project.id, collection)) {
      throw new UnprocessableEntityException({
        code: 'NOT_REMOVABLE',
        message: "Orders can't be removed. Set the status to Cancelled instead.",
      });
    }
    return mapErrors(() =>
      this.records.remove(
        project.id,
        collection,
        body.ids,
        { source: 'OWNER', userId: user.id },
        dataEnv(env),
      ),
    );
  }

  /** BUILD-DEPTH-PLAN BD2.3: "Remove samples", one Undo. */
  @Post('records/:collection/remove-samples')
  @NeedsRight('edit')
  @HttpCode(200)
  removeSamples(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('collection') collection: string,
  ): Promise<WriteRecordsResponse> {
    return mapErrors(() =>
      this.records.removeSamples(project.id, collection, { source: 'OWNER', userId: user.id }),
    );
  }

  @Get('changes')
  @NeedsRight('view')
  changes(
    @CurrentProject() project: ProjectEntity,
    @CurrentGrant() grant: ProjectGrant,
  ): Promise<AppChangeSet[]> {
    // TM8.3: without `customers`, changes to customers' live data aren't listed (nor their ids).
    return this.records.listChangeSets(project.id, 20, {
      withoutCustomers: !grant.rights.has('customers'),
    });
  }

  @Post('changes/:changeSetId/revert')
  @NeedsRight('edit')
  @HttpCode(200)
  async revert(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Param('changeSetId', ParseUUIDPipe) changeSetId: string,
    @CurrentGrant() grant: ProjectGrant,
  ): Promise<WriteRecordsResponse> {
    // TM8.3: undoing a change to customers' live data rewrites it and answers with the records: `customers`'s.
    if (
      !grant.rights.has('customers') &&
      !(await this.records.undoableWithoutCustomers(project.id, changeSetId))
    ) {
      assertRight(grant, 'customers');
    }
    const result = await mapErrors(() =>
      this.records.revert(project.id, changeSetId, { source: 'OWNER', userId: user.id }),
    );
    if (!result) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'No such change.' });
    }
    return result;
  }
}
