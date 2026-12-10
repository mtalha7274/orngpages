import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CodeVersionEntity, ENTITIES, ProjectEntity } from '../../src/database/entities';
import type { SpawnedProcess, Spawner } from '../../src/terminal/terminal-sessions';
import { TERMINAL_SPAWNER } from '../../src/terminal/terminal.service';
import { projectFactory, sectionFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const PASSWORD = 'correcthorsebattery';
const ENV = {
  SINGLE_OWNER: 'true',
  BILLING_ENABLED: 'false',
  CREDITS_ENFORCED: 'false',
  TERMINAL_ENABLED: 'true',
};

/** A stand-in for ttyd: serves its page on the port it was given, only with its own credential. */
class FakeTtyd extends EventEmitter implements SpawnedProcess {
  readonly server: Server;
  constructor(args: string[]) {
    super();
    const port = Number(args[args.indexOf('--port') + 1]);
    const credential = `Basic ${Buffer.from(args[args.indexOf('--credential') + 1]!).toString('base64')}`;
    this.server = createServer((req, res) => {
      if (req.headers.authorization !== credential) {
        res.writeHead(401).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<html>ttyd at ${req.url}</html>`);
    });
    this.server.listen(port, '127.0.0.1');
  }

  kill(): boolean {
    this.server.close(() => this.emit('exit', 0, null));
    return true;
  }
}

/** OPEN-SOURCE-PLAN OS5.1, OS5.2: the Terminal on a self-hosted install, through the real code store and build gate. */
describe('the Terminal (OS5)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let root: string;
  const spawned: FakeTtyd[] = [];
  const previous: Record<string, string | undefined> = {};

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'terminal-it-'));
    for (const [key, value] of Object.entries({ ...ENV, TERMINAL_PROJECTS_DIR: root })) {
      previous[key] = process.env[key];
      process.env[key] = value;
    }
    const spawner: Spawner = (_command, args) => {
      const child = new FakeTtyd(args);
      spawned.push(child);
      return child;
    };
    testApp = await createTestApp({
      edition: 'self-hosted',
      env: { ...ENV, TERMINAL_PROJECTS_DIR: root },
      overrides: [[TERMINAL_SPAWNER, spawner]],
    });
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    await resetState(dataSource);
  });

  afterAll(async () => {
    await testApp.close();
    await Promise.all(
      spawned.map((child) => new Promise((resolve) => child.server.close(resolve))),
    );
    await dataSource.destroy();
    await closeResetStateConnection();
    await rm(root, { recursive: true, force: true });
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const http = () => request(testApp.app.getHttpServer());

  async function owner() {
    await http()
      .post('/api/v1/auth/signup')
      .send({ email: 'owner@example.com', password: PASSWORD })
      .expect(201);
    const login = await http()
      .post('/api/v1/auth/login')
      .send({ email: 'owner@example.com', password: PASSWORD })
      .expect(201);
    const userId = (login.body.user as { id: string }).id;
    const project = await projectFactory(dataSource)({ userId });
    await sectionFactory(dataSource)({ projectId: project.id });
    return { token: login.body.accessToken as string, project };
  }

  it('writes the project to its folder, serves ttyd only with the terminal cookie, and saves folder edits through the gate', async () => {
    const { token, project } = await owner();
    expect(
      (await http().get(`/api/v1/projects/${project.id}`).set('Authorization', `Bearer ${token}`))
        .body.terminal,
    ).toBe(true);

    const opened = await http()
      .post(`/api/v1/projects/${project.id}/terminal`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const folder = opened.body.folder as string;
    // Named after the project's address (2026-12-10), so the owner can tell projects apart.
    expect(folder).toBe(join(root, project.slug));
    expect(await readFile(join(folder, 'site.json'), 'utf8')).toContain('"pages"');
    expect(await readFile(join(folder, 'AGENTS.md'), 'utf8')).toContain('last-save.md');
    expect(await readFile(join(folder, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n');

    // ttyd's page: refused without the cookie, served with it.
    const tty = `/api/v1/projects/${project.id}/terminal/tty/`;
    await http().get(tty).expect(401);
    const redeemed = await http()
      .get(opened.body.url as string)
      .expect(303);
    const cookie = (redeemed.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    expect(redeemed.headers['set-cookie']![0]).toMatch(/HttpOnly; SameSite=Strict/);
    const page = await http().get(tty).set('Cookie', cookie).expect(200);
    expect(page.text).toContain('ttyd at');
    expect(page.headers['content-security-policy']).toContain('frame-ancestors');
    // The ticket was for one use only.
    await http()
      .get(opened.body.url as string)
      .expect(401);

    // A change made in the folder is saved, as the terminal, through the build gate.
    const versions = () =>
      dataSource
        .getRepository(CodeVersionEntity)
        .find({ where: { projectId: project.id }, order: { createdAt: 'DESC' } });
    const before = (await versions()).length;
    await writeFile(join(folder, 'notes.md'), '# Plan\n');
    await expect.poll(async () => (await versions()).length, { timeout: 15_000 }).toBe(before + 1);
    const saved = (await versions())[0]!;
    expect(saved.source).toBe('EXTERNAL');
    expect(saved.externalClient).toBe('Terminal');

    // A file that doesn't build is not saved, and the folder says why.
    await writeFile(
      join(folder, 'src/sections/Broken.tsx'),
      'export default function Broken() { return <div>; }',
    );
    await expect
      .poll(async () => readFile(join(folder, '.orngpages/last-save.md'), 'utf8').catch(() => ''), {
        timeout: 15_000,
      })
      .toContain('refused');
    expect((await versions()).length).toBe(before + 1);

    // Stopping it ends ttyd; the page then answers 503.
    await http()
      .delete(`/api/v1/projects/${project.id}/terminal`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    await http().get(tty).set('Cookie', cookie).expect(503);
  });

  it("puts back a file the owner locked when it's changed in the folder", async () => {
    const { token, project } = await owner();
    const opened = await http()
      .post(`/api/v1/projects/${project.id}/terminal`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const folder = opened.body.folder as string;
    const original = await readFile(join(folder, 'theme.json'), 'utf8');
    await dataSource
      .getRepository(ProjectEntity)
      .update(project.id, { codeLockedPaths: ['theme.json'] });
    await writeFile(join(folder, 'theme.json'), '{}');
    await expect
      .poll(async () => readFile(join(folder, 'theme.json'), 'utf8'), { timeout: 15_000 })
      .toBe(original);
    await http()
      .delete(`/api/v1/projects/${project.id}/terminal`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
  });

  it('answers 404 on an install without the Terminal', async () => {
    const off = await createTestApp({
      edition: 'self-hosted',
      env: { ...ENV, TERMINAL_ENABLED: 'false' },
    });
    try {
      const response = await request(off.app.getHttpServer()).get(
        `/api/v1/projects/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a51/terminal/tty/`,
      );
      expect(response.status).toBe(404);
    } finally {
      await off.close();
    }
  });
});
