import {
  type CardStatus,
  ConnectStripeSchema,
  ORDER_STATUSES,
  type OrderStatus,
  OrderStatusUpdateSchema,
  type OrdersPage,
  type OwnerOrder,
  type StoreOverview,
  StoreSettingsUpdateSchema,
  StripeWebhookSecretSchema,
} from '@repo/shared/app';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentProject } from '../../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NoImpersonation } from '../../auth/no-impersonation.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import type { ProjectEntity } from '../../database/entities';
import { CardPaymentsService } from '../payments/card-payments.service';
import { StoreOwnerService } from './store-owner.service';

class StoreSettingsUpdateDto extends createZodDto(StoreSettingsUpdateSchema) {}
class ConnectStripeDto extends createZodDto(ConnectStripeSchema) {}
class StripeWebhookSecretDto extends createZodDto(StripeWebhookSecretSchema) {}
class OrderStatusUpdateDto extends createZodDto(OrderStatusUpdateSchema) {}
class OrdersQueryDto extends createZodDto(
  z.object({
    status: z.enum(ORDER_STATUSES).optional(),
    cursor: z.string().max(200).optional(),
    search: z.string().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).optional(),
    /** The preview's test orders, or the live site's (the default). */
    env: z.enum(['live', 'preview']).optional(),
  }),
) {}

/** `?env=preview`: the preview's test orders; anything else is the live site's. */
function orderEnv(env: string | undefined): 'live' | 'preview' {
  return env === 'preview' ? 'preview' : 'live';
}

/**
 * DYNAMIC-SITES-PLAN §18.1, DY3.9–3.11: the store on the owner's side. Behind `ProjectAccessGuard` (404 for anyone
 * else's site, in the IDOR table).
 */
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/app/store')
export class StoreOwnerController {
  constructor(
    private readonly store: StoreOwnerService,
    private readonly payments: CardPaymentsService,
  ) {}

  @Get()
  @NeedsRight('view')
  overview(@CurrentProject() project: ProjectEntity): Promise<StoreOverview> {
    return this.store.overview(project);
  }

  @Put('settings')
  settings(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: StoreSettingsUpdateDto,
  ): Promise<StoreOverview> {
    return this.store.updateSettings(project, user.id, body);
  }

  /**
   * DY4.3: card payments. Write-only: the key goes in, only its hint ever comes out. Our team can't use these while
   * signed in as the owner.
   */
  @Put('card')
  @NoImpersonation()
  connectCard(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: ConnectStripeDto,
  ): Promise<CardStatus> {
    return this.payments.connect(project, user.id, body.key);
  }

  /** STORE-LEGAL-REVIEW §3: the link to Stripe's page for "Connect Stripe" (our Stripe App). */
  @Post('card/stripe-app')
  @NoImpersonation()
  startStripeApp(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
  ): { url: string } {
    return this.payments.appInstallUrl(project, user.id);
  }

  @Put('card/webhook-secret')
  @NoImpersonation()
  cardWebhookSecret(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: StripeWebhookSecretDto,
  ): Promise<CardStatus> {
    return this.payments.setWebhookSecret(project, user.id, body.secret);
  }

  @Delete('card')
  @NoImpersonation()
  disconnectCard(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<CardStatus> {
    return this.payments.disconnect(project, user.id);
  }

  @Get('orders')
  @NeedsRight('customers')
  list(
    @CurrentProject() project: ProjectEntity,
    @Query() query: OrdersQueryDto,
  ): Promise<OrdersPage> {
    return this.store.list(project, query);
  }

  @Get('orders.csv')
  @NeedsRight('customers')
  @Header('Cache-Control', 'no-store')
  async csv(
    @CurrentProject() project: ProjectEntity,
    @Query('status') status: string | undefined,
    @Query('env') env: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const filter = ORDER_STATUSES.includes(status as OrderStatus)
      ? (status as OrderStatus)
      : undefined;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="orders${filter ? `-${filter.toLowerCase()}` : ''}.csv"`,
    );
    res.send(await this.store.csv(project, filter, orderEnv(env)));
  }

  @Get('orders/:orderId')
  @NeedsRight('customers')
  get(
    @CurrentProject() project: ProjectEntity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Query('env') env?: string,
  ): Promise<OwnerOrder> {
    return this.store.get(project, orderId, orderEnv(env));
  }

  @Post('orders/:orderId/status')
  @NeedsRight('customers')
  @HttpCode(200)
  status(
    @CurrentProject() project: ProjectEntity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: OrderStatusUpdateDto,
    @Query('env') env?: string,
  ): Promise<OwnerOrder> {
    return this.store.setStatus(project, orderId, body, orderEnv(env));
  }

  /** STORE-RETURN-PLAN SR8.3: the owner got the cash, the transfer or their own method's payment. */
  @Post('orders/:orderId/paid')
  @NeedsRight('customers')
  @HttpCode(200)
  paid(
    @CurrentProject() project: ProjectEntity,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Query('env') env?: string,
  ): Promise<OwnerOrder> {
    return this.store.markPaid(project, orderId, orderEnv(env));
  }
}
