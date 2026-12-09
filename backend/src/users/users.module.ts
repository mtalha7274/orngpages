import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  AgentMessageEntity,
  NotificationEntity,
  UserIdentityEntity,
  PageSectionEntity,
  ProjectEntity,
  UserEntity,
  McpGrantEntity,
} from '../database/entities';
import { PublishingModule } from '../publishing/publishing.module';
import { AccountExportService } from './account-export.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      McpGrantEntity,
      UserEntity,
      ProjectEntity,
      PageSectionEntity,
      AgentMessageEntity,
      NotificationEntity,
      UserIdentityEntity,
    ]),
    AuthModule,
    PublishingModule,
  ],
  controllers: [UsersController],
  providers: [UsersService, AccountExportService],
})
export class UsersModule {}
