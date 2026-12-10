import { AccountFeaturesService } from '../features/account-features.service';
import { AppConfigService } from '../config/app-config.service';
import { terminalConfigured } from '../terminal/terminal-enabled';
import { Body, Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import type { SignInMethods } from '@repo/shared';
import { ZodSerializerDto } from 'nestjs-zod';
import {
  ChangePasswordRequestDto,
  DeleteAccountRequestDto,
  SessionUserDto,
  UpdateProfileRequestDto,
} from '../auth/dto';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { ForProduct } from '../auth/for-product.decorator';
import { NoImpersonation } from '../auth/no-impersonation.decorator';
import { toSessionUser } from '../auth/to-session-user';
import { AccountExportService, type AccountExport } from './account-export.service';
import { UsersService } from './users.service';

/** ORNGBOT-AUTH-PLAN BS2.8: the signed-in account's own routes, for either product's accounts. */
@ForProduct('any')
@Controller('me')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly accountExport: AccountExportService,
    private readonly accountFeatures: AccountFeaturesService,
    private readonly config: AppConfigService,
  ) {}

  /** The account's features (the admin's Features page) and, from them, the AI chat. */
  private async sessionUser(user: Awaited<ReturnType<UsersService['get']>>) {
    const features = await this.accountFeatures.of(user);
    return toSessionUser(
      user,
      features,
      features.includes('builderChat'),
      terminalConfigured(this.config),
    );
  }

  @Get()
  @ZodSerializerDto(SessionUserDto)
  async me(@CurrentUser() user: CurrentUserPayload) {
    return this.sessionUser(await this.users.get(user.id));
  }

  @Patch()
  @ZodSerializerDto(SessionUserDto)
  async update(@CurrentUser() user: CurrentUserPayload, @Body() body: UpdateProfileRequestDto) {
    return this.sessionUser(await this.users.updateProfile(user.id, body));
  }

  @NoImpersonation()
  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: ChangePasswordRequestDto,
  ): Promise<void> {
    await this.users.changePassword(user.id, body.currentPassword, body.newPassword);
  }

  /** B14.1.6: a full, unredacted JSON export for a data access request. */
  @Get('export')
  async export(@CurrentUser() user: CurrentUserPayload): Promise<AccountExport> {
    return this.accountExport.export(user.id);
  }

  @NoImpersonation()
  @Delete()
  @HttpCode(204)
  async deleteAccount(
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: DeleteAccountRequestDto,
  ): Promise<void> {
    await this.users.deleteAccount(user.id, body);
  }

  /** ANALYTICS-SEO-PLAN AS8.5. */
  @Get('sign-in-methods')
  signInMethods(@CurrentUser() user: CurrentUserPayload): Promise<SignInMethods> {
    return this.users.signInMethods(user.id);
  }

  @NoImpersonation()
  @Delete('sign-in-methods/google')
  @HttpCode(204)
  async disconnectGoogle(@CurrentUser() user: CurrentUserPayload): Promise<void> {
    await this.users.disconnectGoogle(user.id);
  }
}
