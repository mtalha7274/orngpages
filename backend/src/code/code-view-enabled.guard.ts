import { type CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

/** CODE-EXPORT-PLAN CE9.2: with `CODE_EXPORT_ENABLED=false` the Code view's routes and the download answer 404. */
@Injectable()
export class CodeViewEnabledGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(): boolean {
    if (!this.config.get('core').CODE_EXPORT_ENABLED) {
      throw new NotFoundException();
    }
    return true;
  }
}
