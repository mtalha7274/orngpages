import { randomUUID } from 'node:crypto';
import { supabaseOrigin } from '@repo/shared/backend';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { vi } from 'vitest';
import { CodeStoreService, type FileEdit } from '../../src/code/code-store.service';
import {
  AgentRunEntity,
  AgentSessionEntity,
  ENTITIES,
  McpClientEntity,
  McpGrantEntity,
  ProjectBackendEntity,
  ProjectEntity,
  SupabaseConnectionEntity,
  UserEntity,
} from '../../src/database/entities';
import { FakeSupabaseDatabase } from '../../src/integrations/supabase/fake-supabase-database.test-helper';
import {
  FakeSupabase,
  type FakeSupabaseProject,
} from '../../src/integrations/supabase/fake-supabase.test-helper';
import { SUPABASE_API } from '../../src/integrations/supabase/supabase-api';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

export const NOTES_TABLE = `create table public.notes (id bigint generated always as identity primary key, user_id uuid not null default auth.uid(), body text);
alter table public.notes enable row level security;
grant select, insert, update, delete on public.notes to authenticated;
create policy "Own notes" on public.notes for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);`;

/**
 * EXTERNAL-BACKEND-PLAN: an owner whose project is connected to Supabase, with their AI connected too: the real api,
 * `FakeSupabase` at the HTTP layer, and a real Postgres as its database. `start` once, `connected` before each test,
 * `clear` after it, `stop` at the end.
 */
export class SupabaseWorld {
  fake!: FakeSupabase;
  database!: FakeSupabaseDatabase;
  remote!: FakeSupabaseProject;
  project!: ProjectEntity;
  token!: string;
  writer!: { grantId: string; clientName: string };
  private readonly realFetch = globalThis.fetch;

  private constructor(
    readonly testApp: TestApp,
    readonly db: DataSource,
  ) {}

  static async start(
    env: Record<string, string> = {},
    imports: unknown[] = [],
    overrides: ReadonlyArray<[token: unknown, value: unknown]> = [],
  ): Promise<SupabaseWorld> {
    const db = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await db.initialize();
    // The chat is on only by its setting, which the app reads once.
    await resetState(db);
    const app = new FakeSupabase();
    const testApp = await createTestApp({
      imports,
      overrides,
      env: {
        SUPABASE_BACKEND_ENABLED: 'true',
        SUPABASE_OAUTH_CLIENT_ID: app.clientId,
        SUPABASE_OAUTH_CLIENT_SECRET: app.clientSecret,
        ...env,
      },
    });
    return new SupabaseWorld(testApp, db);
  }

  get<T>(service: abstract new (...args: never[]) => T): T {
    return this.testApp.app.get(service, { strict: false });
  }

  async connected(): Promise<void> {
    this.fake = new FakeSupabase();
    this.database = await FakeSupabaseDatabase.create(process.env.DATABASE_URL!);
    this.database.attach(this.fake);
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.origin === SUPABASE_API) return this.fake.fetch(input, init);
      if (url.origin === supabaseOrigin(this.remote.ref)) {
        const key = this.remote.keys.find((row) => row.type === 'publishable')!.api_key;
        return this.database.asStranger(url, init ?? {}, key);
      }
      return this.realFetch(input, init);
    });
    this.remote = this.fake.addProject({ name: 'Notes' });
    const email = 'owner@example.com';
    ({ accessToken: this.token } = await signUpVerified(this.testApp, email));
    await this.db.getRepository(UserEntity).update({ email }, { features: ['supabase'] });
    this.project = await this.addProject('Notes');
    await this.connect();
    this.writer = await this.connectAi();
  }

  async addProject(name: string): Promise<ProjectEntity> {
    const created = await this.api().post('/projects').send({ name });
    return this.db.getRepository(ProjectEntity).findOneByOrFail({
      id: (created.body.id ?? created.body.project?.id) as string,
    });
  }

  async clear(): Promise<void> {
    vi.unstubAllGlobals();
    await this.database.destroy();
    await resetState(this.db);
  }

  async stop(): Promise<void> {
    await this.db.destroy();
    await this.testApp.close();
    await closeResetStateConnection();
  }

  api(bearer = this.token) {
    const server = this.testApp.app.getHttpServer();
    const send = (method: 'get' | 'post' | 'put' | 'delete') => (path: string) =>
      request(server)[method](`/api/v1${path}`).set('Authorization', `Bearer ${bearer}`);
    return { get: send('get'), post: send('post'), put: send('put'), delete: send('delete') };
  }

  base(project = this.project): string {
    return `/projects/${project.id}/backend`;
  }

  /** Approves on Supabase (the first time) and takes the Supabase project that's there. */
  async connect(project = this.project): Promise<void> {
    const connections = this.db.getRepository(SupabaseConnectionEntity);
    if (!(await connections.count())) {
      const { body } = await this.api()
        .post(`${this.base(project)}/connect`)
        .send({})
        .expect(200);
      await this.api()
        .post('/integrations/supabase/callback')
        .send(this.fake.approve(body.url))
        .expect(200);
    }
    const connection = await connections.findOneByOrFail({});
    await this.api()
      .post(this.base(project))
      .send({ mode: 'existing', connectionId: connection.id, ref: this.remote.ref })
      .expect(200);
    const row = await this.db
      .getRepository(ProjectBackendEntity)
      .findOneByOrFail({ projectId: project.id });
    if (row.status !== 'ready') throw new Error(`Not connected: ${row.status}`);
  }

  private async connectAi() {
    const client = await this.db.manager.save(
      this.db.manager.create(McpClientEntity, {
        clientId: randomUUID(),
        kind: 'dcr',
        name: 'Claude',
        redirectUris: ['https://claude.ai/callback'],
      }),
    );
    const grant = await this.db.manager.save(
      this.db.manager.create(McpGrantEntity, {
        userId: this.project.userId,
        clientId: client.id,
        scopes: ['projects:write'],
        allProjects: true,
      }),
    );
    return { grantId: grant.id, clientName: 'Claude' };
  }

  /** A turn of our own chat, as the runner has it while its tools run (EB9). */
  async chatRun(
    project = this.project,
    status: AgentRunEntity['status'] = 'RUNNING',
  ): Promise<AgentRunEntity> {
    const session = await this.db.manager.save(
      this.db.manager.create(AgentSessionEntity, {
        projectId: project.id,
        userId: project.userId,
        title: 'Chat',
      }),
    );
    return this.db.manager.save(
      this.db.manager.create(AgentRunEntity, {
        id: randomUUID(),
        sessionId: session.id,
        projectId: project.id,
        userId: project.userId,
        triggerMessageId: randomUUID(),
        clientTimezone: 'UTC',
        promptVersion: 'test',
        status,
        finishedAt: status === 'RUNNING' ? null : new Date(),
      }),
    );
  }

  files(): Promise<Map<string, string>> {
    return this.get(CodeStoreService).readFiles(this.project.id);
  }

  /** Saves files as the owner's AI would. */
  async write(files: Record<string, string>): Promise<void> {
    const edits = Object.entries(files).map(([path, content]): FileEdit => ({
      kind: 'write',
      path,
      content,
    }));
    const saved = await this.get(CodeStoreService).applyEdits(
      this.project.id,
      this.project.userId,
      edits,
      { source: 'EXTERNAL', summary: 'Test files' },
    );
    if (!saved.ok) throw new Error(`Not saved: ${saved.message}`);
  }

  /** The change that waits for the owner, as their page shows it. */
  async waiting() {
    const { body } = await this.api().get(`${this.base()}/changes`).expect(200);
    return body.changes.find((row: { status: string }) => row.status === 'waiting');
  }

  answer(row: { id: string; sha256: string }, approve: boolean, bearer = this.token) {
    return this.api(bearer)
      .post(`${this.base()}/changes/${row.id}/answer`)
      .send({ approve, sha256: row.sha256 });
  }

  /** As if nobody looked at the changes for a while. */
  age(minutes: number): Promise<unknown> {
    return this.db.query(
      `UPDATE backend_changes SET "updatedAt" = now() - interval '${minutes} minutes', "createdAt" = now() - interval '${minutes} minutes'`,
    );
  }
}
