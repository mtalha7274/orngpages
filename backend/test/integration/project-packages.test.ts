import { getQueueToken } from '@nestjs/bullmq';
import { readPackagePreamble, type PackageJobDto } from '@repo/shared';
import type { Queue } from 'bullmq';
import sharp from 'sharp';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppDbService } from '../../src/apps/app-db.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { AppConfigService } from '../../src/config/app-config.service';
import {
  AssetEntity,
  ContactEntity,
  ENTITIES,
  ProjectEntity,
  ProjectPackageEntity,
  SiteSecretEntity,
} from '../../src/database/entities';
import { PackageExportService } from '../../src/project-packages/package-export.service';
import { PackageImportService } from '../../src/project-packages/package-import.service';
import { QUEUE_NAMES } from '../../src/queue/queue-names';
import { SiteSecretsService } from '../../src/secrets/site-secrets.service';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

const SCHEMA = JSON.stringify({
  version: 1,
  collections: {
    notes: { label: 'Notes', kind: 'content', fields: { title: { type: 'text', required: true } } },
  },
});

const as = (req: request.Test, user: { accessToken: string }) =>
  req.set('Authorization', `Bearer ${user.accessToken}`);

/** SELF-HOSTED-TO-HOSTED OS6: a project to a file and back, through the api and the worker's own code. */
describe('project export and import', () => {
  let app: TestApp;
  let db: DataSource;
  let queue: Queue;
  let owner: { accessToken: string; id: string };
  let other: { accessToken: string; id: string };
  let projectId: string;
  let assetId: string;
  let base: string;
  const server = () => app.app.getHttpServer();

  beforeAll(async () => {
    app = await createTestApp();
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
    await resetState(db);
    queue = app.app.get<Queue>(getQueueToken(QUEUE_NAMES.packages));
    base = app.app.get(AppConfigService).get('storage').ASSETS_PUBLIC_BASE_URL;
  });

  beforeEach(async () => {
    const first = await signUpVerified(app, 'owner@example.com');
    const second = await signUpVerified(app, 'other@example.com');
    owner = { accessToken: first.accessToken, id: first.response.body.user.id };
    other = { accessToken: second.accessToken, id: second.response.body.user.id };
    const created = await as(request(server()).post('/api/v1/projects'), owner)
      .send({ name: 'Pool Pros' })
      .expect(201);
    projectId = created.body.id;

    // One photo, linked from the site's code.
    assetId = uuidv7();
    const photo = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#3366aa' },
    })
      .webp()
      .toBuffer();
    await app.storage.putObject(
      'assets',
      `assets/${projectId}/${assetId}/800.webp`,
      photo,
      'image/webp',
    );
    const url = `${base}/assets/${projectId}/${assetId}/800.webp`;
    await db.getRepository(AssetEntity).save({
      id: assetId,
      projectId,
      kind: 'UPLOAD',
      status: 'READY',
      url,
      mimeType: 'image/webp',
      width: 64,
      height: 48,
      sizeBytes: photo.length,
      alt: 'A pool',
      variants: [{ width: 800, format: 'webp', url }],
      palette: ['#3366aa'],
    });
    const store = app.app.get(CodeStoreService);
    await store.ensureCode(projectId);
    const saved = await store.applyEdits(
      projectId,
      owner.id,
      [
        {
          kind: 'write',
          path: 'src/data/photo.json',
          content: JSON.stringify({ hero: url, id: assetId }),
        },
        { kind: 'write', path: 'app/schema.json', content: SCHEMA },
      ],
      { source: 'MIGRATION', summary: 'Test site' },
    );
    if (!saved.ok) throw new Error(`the test site didn’t save: ${saved.message}`);

    // Customers' data: a record, a lead, and a secret.
    await app.app
      .get(AppDbService)
      .withAppScope(projectId, 'live', async ({ records, where }) =>
        records.save(
          records.create({ ...where, collection: 'notes', data: { title: 'Opening hours' } }),
        ),
      );
    const contacts = db.getRepository(ContactEntity);
    await contacts.save(
      contacts.create({
        projectId,
        name: 'Ann',
        email: 'ann@example.com',
        source: 'form',
        notes: '',
      }),
    );
    await app.app
      .get(SiteSecretsService)
      .set(projectId, 'MAILCHIMP_API_KEY', 'mc-secret-value', `owner:${owner.id}`);
  });

  afterEach(async () => {
    app.mail.clear();
    await queue.obliterate({ force: true });
    await resetState(db);
  });

  afterAll(async () => {
    await db.destroy();
    await app.close();
    await closeResetStateConnection();
  });

  /** Exports (the worker's step run here), downloads through the one-time link, returns the file and passphrase. */
  async function exportFile(
    body: Record<string, unknown>,
  ): Promise<{ file: Buffer; passphrase: string | null }> {
    const started = await as(request(server()).post(`/api/v1/projects/${projectId}/package`), owner)
      .send(body)
      .expect(200);
    const job = await queue.getJob(`export-${started.body.job.id}`);
    expect(job).toBeTruthy();
    await app.app.get(PackageExportService).build(job!.data);
    const [done] = (
      await as(request(server()).get(`/api/v1/projects/${projectId}/package`), owner).expect(200)
    ).body as PackageJobDto[];
    expect(done!.status).toBe('done');
    const { url } = (
      await as(request(server()).post(`/api/v1/project-packages/${done!.id}/link`), owner).expect(
        200,
      )
    ).body as { url: string };
    const path = new URL(url).pathname;
    const download = await request(server())
      .get(path)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    // The link works once.
    await request(server()).get(path).expect(404);
    return { file: download.body as Buffer, passphrase: started.body.passphrase };
  }

  /** Starts an import and sends the file in one part. */
  async function upload(user: { accessToken: string }, file: Buffer): Promise<PackageJobDto> {
    const read = readPackagePreamble(new Uint8Array(file));
    if (!read.ok) throw new Error(read.reason);
    const started = await as(request(server()).post('/api/v1/project-imports'), user)
      .send({ preamble: read.preamble, fileName: 'pool-pros.orngpages', bytes: file.length })
      .expect(200);
    await as(request(server()).put(`/api/v1/project-imports/${started.body.id}/parts/1`), user)
      .set('Content-Type', 'application/octet-stream')
      .send(file)
      .expect(200);
    return started.body as PackageJobDto;
  }

  /** Runs the queued import the way the worker does. */
  async function runImport(id: string): Promise<PackageJobDto> {
    const job = (await queue.getJobs(['waiting', 'delayed'])).find((candidate) =>
      candidate.id?.startsWith(`import-${id}-`),
    );
    expect(job).toBeTruthy();
    await app.app.get(PackageImportService).run(job!.data);
    return (await as(request(server()).get(`/api/v1/project-imports/${id}`), other).expect(200))
      .body;
  }

  it('moves the site with its photos to another account, unpublished and with new ids', async () => {
    const { file, passphrase } = await exportFile({ includePeople: false });
    expect(passphrase).toBeNull();
    // Nothing of the old project's addresses is in the file.
    expect(file.includes(Buffer.from(projectId))).toBe(false);

    const started = await upload(other, file);
    await as(request(server()).post(`/api/v1/project-imports/${started.id}/complete`), other)
      .send({})
      .expect(200);
    const done = await runImport(started.id);
    expect(done.status).toBe('done');
    expect(done.error).toBeNull();
    const newId = done.projectId!;
    expect(newId).not.toBe(projectId);

    const project = await db.getRepository(ProjectEntity).findOneByOrFail({ id: newId });
    expect(project.userId).toBe(other.id);
    expect(project.status).toBe('DRAFT');
    expect(project.name).toBe('Pool Pros');
    const files = await app.app.get(CodeStoreService).readFiles(newId);
    const photo = JSON.parse(files.get('src/data/photo.json')!) as { hero: string; id: string };
    const [asset] = await db.getRepository(AssetEntity).findBy({ projectId: newId });
    expect(asset).toBeTruthy();
    expect(photo.id).toBe(asset!.id);
    expect(photo.hero).toBe(`${base}/assets/${newId}/${asset!.id}/800.webp`);
    expect(app.storage.keys()).toContain(`assets/assets/${newId}/${asset!.id}/800.webp`);
    // No customers' data travelled, and the owner is told so.
    expect(await db.getRepository(ContactEntity).countBy({ projectId: newId })).toBe(0);
    expect(done.notes.join(' ')).toMatch(/no customers’ data/);
    expect(project.awaitingSecrets.map((secret) => secret.name)).toEqual(['MAILCHIMP_API_KEY']);
    // The secret's value never travels.
    expect(file.includes(Buffer.from('mc-secret-value'))).toBe(false);
    // It's in the new owner's list, and nothing is left of the file.
    const list = await as(request(server()).get('/api/v1/projects'), other).expect(200);
    expect(list.body.items.map((item: { id: string }) => item.id)).toContain(newId);
    expect(app.storage.keys().some((key) => key.includes(`packages/${started.id}`))).toBe(false);

    // The missing secret shows on the Secrets page until it has a value.
    const secrets = await as(
      request(server()).get(`/api/v1/projects/${newId}/app/secrets`),
      other,
    ).expect(200);
    expect(secrets.body).toEqual([
      expect.objectContaining({ name: 'MAILCHIMP_API_KEY', missing: true }),
    ]);
  });

  it('encrypts customers’ data, asks for the password first and the passphrase on import', async () => {
    await as(request(server()).post(`/api/v1/projects/${projectId}/package`), owner)
      .send({ includePeople: true })
      .expect(403);
    await as(request(server()).post(`/api/v1/projects/${projectId}/package`), owner)
      .send({ includePeople: true, password: 'wrong-password' })
      .expect(403);
    const { file, passphrase } = await exportFile({
      includePeople: true,
      password: 'correcthorsebattery',
    });
    expect(passphrase).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{2,4})+$/);
    expect(file.includes(Buffer.from('ann@example.com'))).toBe(false);
    expect(file.includes(Buffer.from('Opening hours'))).toBe(false);
    expect(app.mail.sent.some((mail) => mail.subject === 'Your project was exported')).toBe(true);

    const started = await upload(other, file);
    const complete = (body: Record<string, unknown>) =>
      as(request(server()).post(`/api/v1/project-imports/${started.id}/complete`), other).send(
        body,
      );
    expect((await complete({}).expect(400)).body.error.code).toBe('PASSPHRASE_REQUIRED');
    expect(
      (await complete({ passphrase: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GG' }).expect(400)).body.error
        .code,
    ).toBe('WRONG_PASSPHRASE');
    await complete({ passphrase: passphrase!.toLowerCase() }).expect(200);
    const done = await runImport(started.id);
    expect(done.status).toBe('done');
    const newId = done.projectId!;
    const [lead] = await db.getRepository(ContactEntity).findBy({ projectId: newId });
    expect(lead?.email).toBe('ann@example.com');
    const records = await app.app
      .get(AppDbService)
      .withAppScope(newId, 'live', ({ records: repo, where }) => repo.findBy(where));
    expect(records.map((record) => record.data.title)).toEqual(['Opening hours']);
    expect(await db.getRepository(SiteSecretEntity).countBy({ projectId: newId })).toBe(0);
  });

  it('refuses a file that isn’t the one the import started with, and leaves nothing behind', async () => {
    const { file } = await exportFile({ includePeople: false });
    const read = readPackagePreamble(new Uint8Array(file));
    if (!read.ok) throw new Error(read.reason);
    const started = await as(request(server()).post('/api/v1/project-imports'), other)
      .send({ preamble: read.preamble, fileName: 'x.orngpages', bytes: file.length })
      .expect(200);
    // The same file again is the same import (a retry after a dropped connection).
    const again = await as(request(server()).post('/api/v1/project-imports'), other)
      .send({ preamble: read.preamble, fileName: 'x.orngpages', bytes: file.length })
      .expect(200);
    expect(again.body.id).toBe(started.body.id);
    // A part of the wrong size is refused; bytes of the right size but another file fail at completion.
    await as(request(server()).put(`/api/v1/project-imports/${started.body.id}/parts/1`), other)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.alloc(10))
      .expect(400);
    await as(request(server()).put(`/api/v1/project-imports/${started.body.id}/parts/1`), other)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.alloc(file.length, 7))
      .expect(200);
    const failed = await as(
      request(server()).post(`/api/v1/project-imports/${started.body.id}/complete`),
      other,
    )
      .send({})
      .expect(200);
    expect(failed.body.status).toBe('failed');
    expect(failed.body.error).toMatch(/isn’t the file/);
    expect(await db.getRepository(ProjectEntity).countBy({ userId: other.id })).toBe(0);
    expect(app.storage.keys().some((key) => key.includes(`packages/${started.body.id}`))).toBe(
      false,
    );
    // Someone else's import isn't theirs to see.
    await as(request(server()).get(`/api/v1/project-imports/${started.body.id}`), owner).expect(
      404,
    );
  });

  it('cleans up a half-made project when the code doesn’t build', async () => {
    const { file } = await exportFile({ includePeople: false });
    const started = await upload(other, file);
    await as(request(server()).post(`/api/v1/project-imports/${started.id}/complete`), other)
      .send({})
      .expect(200);
    const before = new Set(app.storage.keys());
    const store = app.app.get(CodeStoreService);
    const applyEdits = store.applyEdits.bind(store);
    store.applyEdits = async () => ({ ok: false, message: 'Broken JSX' }) as never;
    try {
      const done = await runImport(started.id);
      expect(done.status).toBe('failed');
      expect(done.error).toMatch(/doesn’t build/);
      expect(done.projectId).toBeNull();
    } finally {
      store.applyEdits = applyEdits;
    }
    expect(await db.getRepository(ProjectEntity).countBy({ userId: other.id })).toBe(0);
    // Nothing new is left in storage but the kept file.
    expect(
      app.storage
        .keys()
        .filter((key) => !before.has(key) && !key.includes(`packages/${started.id}`)),
    ).toEqual([]);
    // The file is kept for a day, so it can be tried again.
    const row = await db.getRepository(ProjectPackageEntity).findOneByOrFail({ id: started.id });
    expect(row.storageKey).not.toBeNull();
  });

  it('won’t export a project that shares another project’s data', async () => {
    const second = await as(request(server()).post('/api/v1/projects'), owner)
      .send({ name: 'Staff' })
      .expect(201);
    await db.getRepository(ProjectEntity).update(second.body.id, { dataHomeId: projectId });
    const refused = await as(request(server()).post(`/api/v1/projects/${projectId}/package`), owner)
      .send({ includePeople: false })
      .expect(409);
    expect(refused.body.error.code).toBe('PROJECT_DATA_LINKED');
  });
});
