import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { CodeModule } from '../code/code.module';
import {
  AgentRunEntity,
  McpClientEntity,
  McpGrantEntity,
  McpTokenEntity,
  ProjectEntity,
  RefreshTokenEntity,
  UserEntity,
} from '../database/entities';
import { TerminalAccess } from './terminal-access';
import { TerminalController } from './terminal.controller';
import { nodeSpawner, TERMINAL_SPAWNER, TerminalService } from './terminal.service';

/**
 * OPEN-SOURCE-PLAN OS5.1 to OS5.3: the builder's Terminal. Self-hosted only: the self-hosted edition's api adds it
 * (`edition/self-hosted.ts`), and even then every route answers 404 unless `TERMINAL_ENABLED` (single owner).
 */
@Module({
  imports: [
    JwtModule.register({}),
    TypeOrmModule.forFeature([
      ProjectEntity,
      AgentRunEntity,
      UserEntity,
      RefreshTokenEntity,
      McpClientEntity,
      McpGrantEntity,
      McpTokenEntity,
    ]),
    AuthModule,
    CodeModule,
  ],
  controllers: [TerminalController],
  providers: [
    TerminalAccess,
    TerminalService,
    { provide: TERMINAL_SPAWNER, useValue: nodeSpawner },
  ],
})
export class TerminalModule {}
