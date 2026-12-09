import {
  INSTALL_SERVICE_IDS,
  type InstallKeysResponse,
  type InstallKeyTestResult,
  SetInstallKeyRequestSchema,
} from '@repo/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  type CanActivate,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NoImpersonation } from '../auth/no-impersonation.decorator';
import { AppConfigService } from '../config/app-config.service';
import { InstallKeysService } from './install-keys.service';

/** The Keys page exists only on a single-owner install; elsewhere these routes don't. */
@Injectable()
class SingleOwnerOnly implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(): boolean {
    if (!this.config.get('core').SINGLE_OWNER) throw new NotFoundException();
    return true;
  }
}

/** OPEN-SOURCE-PLAN OS2.2.2: the Keys page's API. The only account on the install is its owner. */
@Controller('install/keys')
@UseGuards(SingleOwnerOnly)
export class InstallKeysController {
  constructor(private readonly keys: InstallKeysService) {}

  @Get()
  state(): InstallKeysResponse {
    return this.keys.state();
  }

  @Put(':name')
  @NoImpersonation()
  set(
    @CurrentUser() user: CurrentUserPayload,
    @Param('name') name: string,
    @Body() body: unknown,
  ): Promise<InstallKeysResponse> {
    const parsed = SetInstallKeyRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Enter a value.');
    return this.keys.set(name, parsed.data.value, user.id);
  }

  @Delete(':name')
  @NoImpersonation()
  clear(@Param('name') name: string): Promise<InstallKeysResponse> {
    return this.keys.clear(name);
  }

  @Post('test/:service')
  test(
    @CurrentUser() user: CurrentUserPayload,
    @Param('service') service: string,
  ): Promise<InstallKeyTestResult> {
    const id = INSTALL_SERVICE_IDS.find((candidate) => candidate === service);
    if (!id) throw new NotFoundException();
    return this.keys.test(id, user.email);
  }
}
