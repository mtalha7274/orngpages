import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlatformSettingEntity, ProjectEntity } from '../../database/entities';
import { OrngBotConnectClient } from './orngbot-connect.service';
import {
  OrngBotConnectCallbackController,
  OrngBotIntegrationController,
} from './orngbot-integration.controller';
import { OrngBotIntegrationModule } from './orngbot-integration.module';

/** BA7.2, ORNGBOT-CONNECT-PLAN OC2: the Chatbot tab's routes and "Connect with OrngBot" (api process). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, PlatformSettingEntity]),
    OrngBotIntegrationModule,
  ],
  controllers: [OrngBotIntegrationController, OrngBotConnectCallbackController],
  providers: [OrngBotConnectClient],
})
export class OrngBotIntegrationApiModule {}
