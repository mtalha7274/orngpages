import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService, TypeOrmHealthIndicator } from '@nestjs/terminus';
import { Public } from '../auth/public.decorator';
import { RedisHealthIndicator } from './redis-health.indicator';
import { S3HealthIndicator } from './s3-health.indicator';

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    private readonly s3: S3HealthIndicator,
  ) {}

  /** Liveness: the process is up. No dependency checks — a flaky dependency shouldn't restart the pod. */
  @Public()
  @Get()
  @HealthCheck()
  liveness() {
    return this.health.check([]);
  }

  /** Readiness: Postgres, Redis and S3 all respond (B1.7.1). */
  @Public()
  @Get('ready')
  @HealthCheck()
  readiness() {
    return this.health.check([
      () => this.db.pingCheck('database'),
      () => this.redis.check('redis'),
      () => this.s3.check('storage'),
    ]);
  }
}
