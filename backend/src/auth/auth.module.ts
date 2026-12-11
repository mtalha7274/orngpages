import { GoogleAuthController } from './google/google-auth.controller';
import { GoogleAuthService } from './google/google-auth.service';
import { AdminAuditModule } from '../admin/admin-audit.module';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EntitlementModule } from '../plans/entitlement.module';
import {
  EmailTokenEntity,
  ProjectEntity,
  RefreshTokenEntity,
  UserEntity,
  UserIdentityEntity,
} from '../database/entities';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EntitlementGuard } from './entitlement.guard';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PasswordService } from './password.service';
import { ProjectAccessGuard } from './project-access.guard';
import { TokenService } from './token.service';

/**
 * Guard order (B3.3.4), outside-in:
 * 1. `JwtAuthGuard` — global (`APP_GUARD` here). Populates `req.user` or rejects with 401.
 * 2. `ProjectAccessGuard` — per-controller, on any route with a `:projectId` param. Needs `req.user`; asks
 *    `ProjectAccess` for the route's right (`@NeedsRight`, else the owner's; TEAMS-PLAN TM1).
 * 3. `EntitlementGuard` — per-route, only on routes that require an active subscription (e.g. `publish_site`,
 *    B13.4). Needs `req.project` when it checks per-project entitlement, so it always comes after guard 2.
 */
@Module({
  imports: [
    JwtModule.register({}),
    TypeOrmModule.forFeature([
      UserEntity,
      RefreshTokenEntity,
      EmailTokenEntity,
      ProjectEntity,
      UserIdentityEntity,
    ]),
    EntitlementModule,
    AdminAuditModule,
  ],
  controllers: [AuthController, GoogleAuthController],
  providers: [
    AuthService,
    GoogleAuthService,
    PasswordService,
    TokenService,
    ProjectAccessGuard,
    EntitlementGuard,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
  exports: [
    AuthService,
    GoogleAuthService,
    PasswordService,
    TokenService,
    ProjectAccessGuard,
    EntitlementGuard,
    // Re-exports the whole module (rather than `EntitlementService` directly, which Nest refuses since this
    // module only imports it) so `ChatModule`'s `PublishSiteTool` can inject it via `AuthModule` too.
    EntitlementModule,
  ],
})
export class AuthModule {}
