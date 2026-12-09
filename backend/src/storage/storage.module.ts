import { S3Client } from '@aws-sdk/client-s3';
import { Global, Module } from '@nestjs/common';
import { AppConfigModule } from '../config/app-config.module';
import { AppConfigService } from '../config/app-config.service';
import { S3_CLIENT, StorageService } from './storage.service';

@Global()
@Module({
  imports: [AppConfigModule.forRoot({ requiredGroups: [] })],
  providers: [
    {
      provide: S3_CLIENT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } =
          config.get('storage');
        return new S3Client({
          endpoint: S3_ENDPOINT,
          region: S3_REGION,
          // RustFS (local dev) needs path-style; R2 accepts it too.
          forcePathStyle: true,
          credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
        });
      },
    },
    StorageService,
  ],
  exports: [StorageService, S3_CLIENT],
})
export class StorageModule {}
