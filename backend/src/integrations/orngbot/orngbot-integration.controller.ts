import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  type ChatbotConnectFinish,
  ChatbotConnectFinishSchema,
  type ChatbotConnectResult,
  type ChatbotConnectStart,
  type PickChatbotBot,
  PickChatbotBotSchema,
  ProjectChatbotSchema,
  type UpdateProjectChatbot,
  UpdateProjectChatbotSchema,
} from '@repo/shared/assistant';
import { ZodSerializerDto, ZodValidationPipe, createZodDto } from 'nestjs-zod';
import { CurrentProject } from '../../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NoImpersonation } from '../../auth/no-impersonation.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import { ProjectEntity } from '../../database/entities';
import { OrngBotConnectClient } from './orngbot-connect.service';
import { OrngBotIntegrationService } from './orngbot-integration.service';

class ProjectChatbotDto extends createZodDto(ProjectChatbotSchema) {}

/**
 * ORNGBOT-CONNECT-PLAN OC2.4: a project's Chatbot tab. The owner connects their OrngBot account, picks the bot, and
 * chooses whether its popup shows on the site; everything else about the bot is managed in OrngBot.
 */
@Controller('projects/:projectId/chatbot')
@UseGuards(ProjectAccessGuard)
export class OrngBotIntegrationController {
  constructor(
    private readonly integration: OrngBotIntegrationService,
    private readonly connect: OrngBotConnectClient,
  ) {}

  @Get()
  @NeedsRight('view')
  @ZodSerializerDto(ProjectChatbotDto)
  get(@CurrentProject() project: ProjectEntity, @CurrentUser() user: CurrentUserPayload) {
    // TEAMS-PLAN: a team member sees the bot, not which of the owner's other projects use it.
    return this.integration.state(project, { owner: user.id === project.userId });
  }

  @Patch()
  @ZodSerializerDto(ProjectChatbotDto)
  update(
    @CurrentProject() project: ProjectEntity,
    @Body(new ZodValidationPipe(UpdateProjectChatbotSchema)) body: UpdateProjectChatbot,
  ) {
    return this.integration.update(project, body);
  }

  /** OC2.2: where to send the owner to approve on OrngBot. */
  @Post('connect')
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  start(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<ChatbotConnectStart> {
    return this.connect.start(project, user.id);
  }

  /** OC2.3: the bot this project uses; null makes a new one. */
  @Post('bot')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ZodSerializerDto(ProjectChatbotDto)
  pick(
    @CurrentProject() project: ProjectEntity,
    @Body(new ZodValidationPipe(PickChatbotBotSchema)) body: PickChatbotBot,
  ) {
    return this.integration.pick(project, body.botId);
  }

  /** OC2.5: the key goes back to OrngBot; the bot stays in the owner's OrngBot account. */
  @Post('disconnect')
  @HttpCode(204)
  @NoImpersonation()
  async disconnect(@CurrentProject() project: ProjectEntity): Promise<void> {
    await this.connect.disconnect(project);
  }
}

/** OC2.2: the callback page (`/connect/chatbot/callback`) hands back what OrngBot sent. */
@Controller('orngbot/connect')
export class OrngBotConnectCallbackController {
  constructor(private readonly connect: OrngBotConnectClient) {}

  @Post('callback')
  @HttpCode(200)
  @NoImpersonation()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  finish(
    @CurrentUser() user: CurrentUserPayload,
    @Body(new ZodValidationPipe(ChatbotConnectFinishSchema)) body: ChatbotConnectFinish,
  ): Promise<ChatbotConnectResult> {
    return this.connect.finish(user.id, body);
  }
}
