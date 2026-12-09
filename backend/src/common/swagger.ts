import { PRODUCT_NAME } from '@repo/shared';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/** OpenAPI at `/api/docs`, non-prod only (B1.3.8). CI exports the JSON document as a build artifact. */
export function setupSwagger(app: INestApplication, nodeEnv: string): void {
  if (nodeEnv === 'production') {
    return;
  }
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle(`${PRODUCT_NAME} API`).setVersion('1').addBearerAuth().build(),
  );
  SwaggerModule.setup('api/docs', app, document);
}
