import {
  AdminAiSettingsQuerySchema,
  type AdminAiSettingsResponse,
  AdminResetAiSettingRequestSchema,
  AdminSetAiSettingRequestSchema,
} from '@repo/shared/admin';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { AiSettingsService } from '../ai-settings/ai-settings.service';
import { AdminAuditService } from './admin-audit.service';
import type { AdminRequest } from './admin.guard';
import { AdminRoute, ClientIp } from './admin-route.decorator';

class AdminSetAiSettingRequestDto extends createZodDto(AdminSetAiSettingRequestSchema) {}
class AdminResetAiSettingRequestDto extends createZodDto(AdminResetAiSettingRequestSchema) {}
class AdminAiSettingsQueryDto extends createZodDto(AdminAiSettingsQuerySchema) {}

/**
 * AI-SETTINGS-PLAN AM1: the AI settings page. Models, efforts, switches and limits change live for every process;
 * every change and reset is audited (`ai.setting`). API keys and the env-only settings (AM0.1) aren't writable here.
 * Each product has its own page (`?product=`, you 2026-12-14); a key belongs to one product, so a change answers with
 * that product's page.
 */
@AdminRoute()
@Controller('admin/ai-settings')
export class AdminAiSettingsController {
  constructor(
    private readonly settings: AiSettingsService,
    private readonly audit: AdminAuditService,
  ) {}

  @Get()
  list(@Query() query: AdminAiSettingsQueryDto): Promise<AdminAiSettingsResponse> {
    return this.settings.list(query.product);
  }

  @Put(':key')
  @HttpCode(200)
  async set(
    @Param('key') key: string,
    @Body() body: AdminSetAiSettingRequestDto,
    @Req() req: AdminRequest,
    @ClientIp() ip: string | null,
  ): Promise<AdminAiSettingsResponse> {
    const change = await this.settings.set(key, body.value, req.admin?.email ?? null);
    await this.audit.record({
      action: 'ai.setting',
      targetType: 'platform',
      targetId: key,
      reason: body.reason,
      before: { value: change.before },
      after: { value: change.after, product: this.settings.productOf(key) },
      ip,
    });
    return this.settings.list(this.settings.productOf(key));
  }

  @Post(':key/reset')
  @HttpCode(200)
  async reset(
    @Param('key') key: string,
    @Body() body: AdminResetAiSettingRequestDto,
    @ClientIp() ip: string | null,
  ): Promise<AdminAiSettingsResponse> {
    const change = await this.settings.reset(key);
    await this.audit.record({
      action: 'ai.setting.reset',
      targetType: 'platform',
      targetId: key,
      reason: body.reason,
      before: { value: change.before },
      after: { value: change.after, product: this.settings.productOf(key) },
      ip,
    });
    return this.settings.list(this.settings.productOf(key));
  }
}
