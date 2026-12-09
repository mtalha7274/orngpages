import { HeadBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { AppConfigService } from '../config/app-config.service';
import { S3_CLIENT } from '../storage/storage.service';

@Injectable()
export class S3HealthIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    @Inject(S3_CLIENT) private readonly client: S3Client,
    private readonly config: AppConfigService,
  ) {}

  check(key: string) {
    return this.healthIndicatorService
      .check(key)
      .attempt(async () => {
        const { S3_BUCKET_ASSETS } = this.config.get('storage');
        await this.client.send(new HeadBucketCommand({ Bucket: S3_BUCKET_ASSETS }));
      })
      .withTimeout(2_000);
  }
}
