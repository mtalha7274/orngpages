import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { RedisModule } from '../redis/redis.module';
import { StorageModule } from '../storage/storage.module';
import { HealthController } from './health.controller';
import { RedisHealthIndicator } from './redis-health.indicator';
import { S3HealthIndicator } from './s3-health.indicator';

@Module({
  imports: [TerminusModule, RedisModule, StorageModule],
  controllers: [HealthController],
  providers: [RedisHealthIndicator, S3HealthIndicator],
})
export class HealthModule {}
