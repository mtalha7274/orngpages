import { Body, Controller, HttpCode, Module, Post } from '@nestjs/common';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createAppsApp } from './apps-http';

@Controller('_api/v1')
class EchoController {
  @Post('echo')
  @HttpCode(200)
  echo(@Body() body: unknown) {
    return { body };
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

describe('createAppsApp', () => {
  let app: Awaited<ReturnType<typeof createAppsApp>> | undefined;
  afterAll(async () => {
    await app?.close();
  });

  it("gives the apps process's routes their JSON body (production had none, 2026-10-18)", async () => {
    app = await createAppsApp(EchoModule, { logger: false });
    const response = await request(app.getHttpServer())
      .post('/_api/v1/echo')
      .send({ email: 'visitor@example.com' })
      .expect(200);
    expect(response.body).toEqual({ body: { email: 'visitor@example.com' } });
    // The security headers reach the routes too.
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
});
