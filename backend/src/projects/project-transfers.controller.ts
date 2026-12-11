import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { createZodDto, ZodSerializerDto } from 'nestjs-zod';
import {
  AcceptProjectTransferSchema,
  CreateProjectTransferSchema,
  ProjectSettingsSchema,
  ProjectTransferSchema,
  TransferInvitationSchema,
  TransferAcceptedSchema,
} from '@repo/shared';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { NoImpersonation } from '../auth/no-impersonation.decorator';
import type { ProjectEntity } from '../database/entities';
import { ProjectTransfersService } from './project-transfers.service';

class CreateTransferDto extends createZodDto(CreateProjectTransferSchema) {}
class SettingsDto extends createZodDto(ProjectSettingsSchema) {}
class TransferDto extends createZodDto(ProjectTransferSchema) {}
class InvitationDto extends createZodDto(TransferInvitationSchema) {}
class AcceptedDto extends createZodDto(TransferAcceptedSchema) {}

@Controller('projects/:projectId')
@UseGuards(ProjectAccessGuard)
export class ProjectSettingsController {
  constructor(private readonly transfers: ProjectTransfersService) {}
  @Get('settings')
  @ZodSerializerDto(SettingsDto)
  settings(@CurrentProject() project: ProjectEntity) {
    return this.transfers.settings(project);
  }
  @Get('transfer')
  get(@CurrentProject() project: ProjectEntity) {
    return this.transfers.get(project);
  }
  @Post('transfer')
  @NoImpersonation()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ZodSerializerDto(TransferDto)
  send(@CurrentProject() project: ProjectEntity, @Body() body: CreateTransferDto) {
    return this.transfers.send(project, body.email, body.keepSender);
  }
  @Post('transfer/resend')
  @NoImpersonation()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ZodSerializerDto(TransferDto)
  resend(@CurrentProject() project: ProjectEntity) {
    return this.transfers.send(project);
  }
  @Delete('transfer')
  @NoImpersonation()
  @HttpCode(204)
  cancel(@CurrentProject() project: ProjectEntity) {
    return this.transfers.cancel(project);
  }
}

@Controller('project-transfers')
@NoImpersonation()
export class ProjectTransferRecipientController {
  constructor(private readonly transfers: ProjectTransfersService) {}
  @Get(':token')
  @ZodSerializerDto(InvitationDto)
  inspect(@Param('token') token: string, @CurrentUser() user: CurrentUserPayload) {
    return this.transfers.inspect(token, user.id);
  }
  @Post(':token/accept')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ZodSerializerDto(AcceptedDto)
  accept(
    @Param('token') token: string,
    @CurrentUser() user: CurrentUserPayload,
    // The body is optional (older clients send none), so it's read here rather than as a DTO.
    @Body() body: unknown,
  ) {
    const parsed = AcceptProjectTransferSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException('keepSender must be true or false.');
    return this.transfers.accept(token, user.id, parsed.data.keepSender);
  }
}
