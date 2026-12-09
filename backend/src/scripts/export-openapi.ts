import { PRODUCT_NAME } from '@repo/shared';
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ApiModule } from '../api.module';
import { SELF_HOSTED } from '../edition/self-hosted';

/** Generates `openapi.json` without starting the HTTP listener (CI artifact, B1.3.8). */
async function main(): Promise<void> {
  const app = await NestFactory.create(ApiModule.register(SELF_HOSTED), {
    logger: false,
    abortOnError: false,
  });
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle(`${PRODUCT_NAME} API`).setVersion('1').addBearerAuth().build(),
  );
  writeFileSync('openapi.json', JSON.stringify(document, null, 2));
  await app.close();
}

main().catch((error: unknown) => {
  console.error('Failed to export openapi.json', error);
  process.exitCode = 1;
});
