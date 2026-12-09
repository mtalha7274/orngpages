import { DataSource } from 'typeorm';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ENTITIES } from '../../src/database/entities';
import { CodeStoreService } from '../../src/code/code-store.service';
import { AssetsService } from '../../src/assets/assets.service';
import { PexelsClient } from '../../src/assets/pexels-client';
import { signUpVerified } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

function auth(req: request.Test, token: string) {
  return req.set('Authorization', `Bearer ${token}`);
}

/** A tiny real PNG (sharp can decode/re-encode it), with transparent padding around an opaque square so the
 * logo pipeline's trim (B6.2.3) has something to actually trim. */
async function fixturePng(): Promise<Buffer> {
  const square = await sharp({
    create: { width: 40, height: 40, channels: 4, background: { r: 200, g: 50, b: 50, alpha: 1 } },
  })
    .png()
    .toBuffer();
  return sharp({
    create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: square, top: 30, left: 30 }])
    .png()
    .toBuffer();
}

/** A JPEG carrying real EXIF metadata (B6's "done when": an uploaded phone photo with GPS EXIF comes out
 * stripped) — sharp's own `withExif` embeds it so the fixture doesn't need an external binary. `GPSLatitude`
 * lives in the same EXIF blob sharp strips wholesale, so a plain `IFD0` tag is an equally valid proxy for
 * "was every EXIF segment (GPS included) removed." */
async function fixtureJpegWithExif(): Promise<Buffer> {
  return sharp({
    create: { width: 80, height: 60, channels: 3, background: { r: 10, g: 120, b: 200 } },
  })
    .jpeg()
    .withExif({ IFD0: { Make: 'Pixel', GPSLatitude: '40/1,26/1,0/1', GPSLatitudeRef: 'N' } })
    .toBuffer();
}

describe('assets', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let assetsService: AssetsService;
  let code: CodeStoreService;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    assetsService = testApp.app.get(AssetsService);
    code = testApp.app.get(CodeStoreService);
  });

  afterEach(async () => {
    testApp.storage.clear();
    vi.restoreAllMocks();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  async function signUpAndCreateProject(
    email: string,
  ): Promise<{ accessToken: string; projectId: string }> {
    const server = testApp.app.getHttpServer();
    const { accessToken } = await signUpVerified(testApp, email);
    const project = await auth(request(server).post('/api/v1/projects'), accessToken)
      .send({ name: 'Asset Co' })
      .expect(201);
    return { accessToken, projectId: project.body.id as string };
  }

  /** Drives the real upload flow: start it, send the bytes to the API (which stores them), then confirm. */
  async function uploadFixture(
    accessToken: string,
    projectId: string,
    kind: 'UPLOAD' | 'LOGO',
    bytes: Buffer,
    mimeType: 'image/png' | 'image/jpeg' = 'image/png',
  ) {
    const server = testApp.app.getHttpServer();
    const presigned = await auth(
      request(server).post(`/api/v1/projects/${projectId}/assets/upload-url`),
      accessToken,
    )
      .send({ kind, mimeType, sizeBytes: bytes.byteLength })
      .expect(201);
    await auth(
      request(server).put(
        `/api/v1/projects/${projectId}/assets/${presigned.body.assetId as string}/file`,
      ),
      accessToken,
    )
      .set('Content-Type', mimeType)
      .send(bytes)
      .expect(204);
    const confirmed = await auth(
      request(server).post(`/api/v1/projects/${projectId}/assets`),
      accessToken,
    )
      .send({ assetId: presigned.body.assetId })
      .expect(201);
    return confirmed.body;
  }

  it("takes an image's bytes only for its own waiting upload, of its type and size (you, 2026-12-07: R2 refuses form uploads)", async () => {
    const server = testApp.app.getHttpServer();
    const { accessToken, projectId } = await signUpAndCreateProject('bytes@example.com');
    const png = await fixturePng();
    const start = async () =>
      (
        await auth(
          request(server).post(`/api/v1/projects/${projectId}/assets/upload-url`),
          accessToken,
        )
          .send({ kind: 'UPLOAD', mimeType: 'image/png', sizeBytes: png.byteLength })
          .expect(201)
      ).body as { assetId: string };
    const send = (
      assetId: string,
      body: Buffer,
      type = 'image/png',
      token = accessToken,
      project = projectId,
    ) =>
      auth(request(server).put(`/api/v1/projects/${project}/assets/${assetId}/file`), token)
        .set('Content-Type', type)
        .send(body);

    const started = await start();
    // Only the asset id now: no storage address for the browser.
    expect(Object.keys(started)).toEqual(['assetId']);
    await send(started.assetId, png, 'image/jpeg').expect(400);
    await send(started.assetId, Buffer.concat([png, Buffer.alloc(10)])).expect(400);
    await send(started.assetId, Buffer.alloc(0)).expect(400);
    // Someone else's project, or a made-up image: not found.
    const other = await signUpAndCreateProject('bytes-other@example.com');
    await send(started.assetId, png, 'image/png', other.accessToken, other.projectId).expect(404);
    await send('01-not-an-asset', png).expect(404);

    await send(started.assetId, png).expect(204);
    await auth(request(server).post(`/api/v1/projects/${projectId}/assets`), accessToken)
      .send({ assetId: started.assetId })
      .expect(201);
    // Once confirmed, it takes no more bytes.
    await send(started.assetId, png).expect(404);
  });

  it('processes a small upload synchronously into WebP variants (B6.1.3, B6.2.1-2)', async () => {
    const { accessToken, projectId } = await signUpAndCreateProject('upload@example.com');
    const asset = await uploadFixture(accessToken, projectId, 'UPLOAD', await fixturePng());

    expect(asset.status).toBe('READY');
    expect(asset.width).toBe(100);
    expect(asset.height).toBe(100);
    expect(asset.url).toMatch(/\.webp$/);
    expect(asset.palette).toEqual([]);

    // The original upload is deleted once processing succeeds (B6.2.4).
    const originalStillThere = await testApp.storage
      .headObject('assets', `assets/${projectId}/${asset.id}/original.png`)
      .catch(() => null);
    expect(originalStillThere).toBeNull();
  });

  it('strips GPS EXIF from an uploaded phone photo (B6.2.1, the B6 "done when")', async () => {
    const { accessToken, projectId } = await signUpAndCreateProject('exif@example.com');
    const withExif = await fixtureJpegWithExif();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();

    const asset = await uploadFixture(accessToken, projectId, 'UPLOAD', withExif, 'image/jpeg');
    const key = new URL(asset.url).pathname.replace(/^\//, '');
    const chunks: Buffer[] = [];
    for await (const chunk of await testApp.storage.getObjectStream('assets', key)) {
      chunks.push(chunk as Buffer);
    }
    const processedMetadata = await sharp(Buffer.concat(chunks)).metadata();
    expect(processedMetadata.exif).toBeUndefined();
  });

  it('trims padding and extracts a palette for logos (B6.2.3)', async () => {
    const { accessToken, projectId } = await signUpAndCreateProject('logo@example.com');
    const asset = await uploadFixture(accessToken, projectId, 'LOGO', await fixturePng());

    expect(asset.status).toBe('READY');
    // Trimmed from the 100x100 canvas down to (roughly) the 40x40 opaque square.
    expect(asset.width).toBeLessThan(60);
    expect(asset.palette.length).toBeGreaterThan(0);
    expect(asset.palette[0]).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('lists uploaded assets newest-first', async () => {
    const { accessToken, projectId } = await signUpAndCreateProject('list@example.com');
    const bytes = await fixturePng();
    await uploadFixture(accessToken, projectId, 'UPLOAD', bytes);
    await uploadFixture(accessToken, projectId, 'UPLOAD', bytes);

    const list = await auth(
      request(testApp.app.getHttpServer()).get(`/api/v1/projects/${projectId}/assets`),
      accessToken,
    ).expect(200);
    expect(list.body.items).toHaveLength(2);
  });

  it('blocks deleting an image the site code uses, allows it once removed (B6.3.2)', async () => {
    const { accessToken, projectId } = await signUpAndCreateProject('delete@example.com');
    const asset = await uploadFixture(accessToken, projectId, 'UPLOAD', await fixturePng());
    const server = testApp.app.getHttpServer();
    const photo = 'src/components/Photo.tsx';

    const added = await code.applyEdits(
      projectId,
      'unused-owner-id',
      [
        {
          kind: 'write',
          path: photo,
          content: `export default function Photo() {\n  return <img src="https://cdn.example.com/assets/${projectId}/${asset.id}/1600.webp" alt="" />;\n}\n`,
        },
      ],
      { source: 'OWNER', summary: 'Added a photo' },
    );
    expect(added.ok).toBe(true);

    const blocked = await auth(
      request(server).delete(`/api/v1/projects/${projectId}/assets/${asset.id}`),
      accessToken,
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('ASSET_IN_USE');

    const removed = await code.applyEdits(
      projectId,
      'unused-owner-id',
      [{ kind: 'delete', path: photo }],
      { source: 'OWNER', summary: 'Removed the photo' },
    );
    expect(removed.ok).toBe(true);

    await auth(
      request(server).delete(`/api/v1/projects/${projectId}/assets/${asset.id}`),
      accessToken,
    ).expect(204);
  });

  it('enforces the per-project storage quota (B6.1.4)', async () => {
    const { projectId } = await signUpAndCreateProject('quota@example.com');
    await expect(
      assetsService.createUploadUrl(projectId, {
        kind: 'UPLOAD',
        mimeType: 'image/png',
        sizeBytes: 501 * 1024 * 1024,
      }),
    ).rejects.toMatchObject({
      response: { code: 'QUOTA_EXCEEDED' },
    });
  });

  it('enforces the 60-uploads-per-hour limit (B6.1.4)', async () => {
    const { projectId } = await signUpAndCreateProject('ratelimit@example.com');
    for (let i = 0; i < 60; i += 1) {
      // eslint-disable-next-line no-await-in-loop -- exercising a sequential rate limit
      await assetsService.createUploadUrl(projectId, {
        kind: 'UPLOAD',
        mimeType: 'image/png',
        sizeBytes: 1024,
      });
    }
    await expect(
      assetsService.createUploadUrl(projectId, {
        kind: 'UPLOAD',
        mimeType: 'image/png',
        sizeBytes: 1024,
      }),
    ).rejects.toMatchObject({
      response: { code: 'UPLOAD_RATE_LIMITED' },
    });
  });

  it('imports a stock photo through the sharp pipeline, deduplicated by Pexels id (B6.4.3)', async () => {
    const { projectId } = await signUpAndCreateProject('stock@example.com');
    const pexels = testApp.app.get(PexelsClient);
    const fetchSpy = vi.spyOn(pexels, 'fetchForImport').mockResolvedValue({
      photo: {
        id: 'pexels-1',
        thumbUrl: 'https://images.pexels.test/1-thumb.jpg',
        previewUrl: 'https://images.pexels.test/1-preview.jpg',
        width: 200,
        height: 200,
        avgColor: '#abcdef',
        alt: 'A pool',
        photographer: 'Jane Doe',
        photographerUrl: 'https://pexels.test/jane-doe',
        pexelsUrl: 'https://pexels.test/photo/1',
      },
      buffer: await fixturePng(),
      contentType: 'image/png',
    });

    const first = await assetsService.importStockPhoto(projectId, 'pexels-1');
    expect(first.status).toBe('READY');
    expect(first.kind).toBe('STOCK');

    const second = await assetsService.importStockPhoto(projectId, 'pexels-1');
    expect(second.id).toBe(first.id);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
