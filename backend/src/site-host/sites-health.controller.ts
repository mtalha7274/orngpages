import { Controller, Get } from '@nestjs/common';

@Controller('_health')
export class SitesHealthController {
  @Get()
  liveness() {
    return { status: 'ok' };
  }
}
