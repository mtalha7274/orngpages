import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import type { FakeCall, FakeSupabase } from './fake-supabase.test-helper';

/** What a new Supabase project has that the gate depends on: roles, sign-in helpers, file storage. */
const BASE = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select current_user::text $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid);
alter table storage.objects enable row level security;
grant all on storage.objects to anon, authenticated, service_role;
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(value text, called text) returns uuid language sql as $$ insert into vault.secrets (name, secret) values (called, value) returning id $$;
create function vault.update_secret(which uuid, value text) returns void language sql as $$ update vault.secrets set secret = value where id = which $$;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(called text, times text, what text) returns bigint language sql as $$ insert into cron.job values (called, times, what) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create function cron.unschedule(called text) returns boolean language sql as $$ delete from cron.job where jobname = called returning true $$;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/** EXTERNAL-BACKEND-PLAN EB4: a real Postgres database behind `FakeSupabase`, so changes, rollbacks and rules are real. */
export class FakeSupabaseDatabase {
  readonly migrations: { version: string; name: string; query: string; key: string }[] = [];
  /** The answer gets lost after the change ran. */
  loseNextAnswer = false;
  /** Changes run, counting each time one was sent again. */
  sent = 0;

  private constructor(
    private readonly admin: string,
    private readonly name: string,
    readonly client: Client,
  ) {}

  static async create(databaseUrl: string): Promise<FakeSupabaseDatabase> {
    const name = `supabase_${randomBytes(6).toString('hex')}`;
    const admin = new Client({ connectionString: databaseUrl });
    await admin.connect();
    await admin.query(`create database ${name}`);
    await admin.end();
    const url = new URL(databaseUrl);
    url.pathname = `/${name}`;
    const client = new Client({ connectionString: url.toString() });
    await client.connect();
    await client.query(BASE);
    return new FakeSupabaseDatabase(databaseUrl, name, client);
  }

  async destroy(): Promise<void> {
    await this.client.end();
    const admin = new Client({ connectionString: this.admin });
    await admin.connect();
    await admin.query(`drop database ${this.name}`);
    await admin.end();
  }

  /** As a browser asks: a stranger, or the visitor with this id. */
  async as(user: string | null, sql: string): Promise<Record<string, unknown>[]> {
    await this.client.query('begin');
    try {
      await this.client.query(`set local role ${user ? 'authenticated' : 'anon'}`);
      await this.client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? '']);
      const { rows } = await this.client.query<Record<string, unknown>>(sql);
      await this.client.query('commit');
      return rows;
    } catch (error) {
      await this.client.query('rollback');
      throw error;
    }
  }

  /**
   * Runs a change like Supabase: all of it or nothing, every time it's sent. The key only names its history entry: the
   * same key again replaces that entry (EB1.2, 2026-12-22).
   */
  async migrate(query: string, name: string, key: string): Promise<void> {
    // Many statements in one call are one transaction.
    await this.client.query(query);
    // Supabase makes its history table with the first change.
    await this.client.query(
      'create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key)',
    );
    this.sent += 1;
    const version = String(20_261_221_000_000 + this.sent);
    const same = this.migrations.findIndex((row) => row.key === key);
    if (same !== -1) this.migrations.splice(same, 1);
    this.migrations.push({ version, name, query, key });
  }

  /** `https://<ref>.supabase.co` as a stranger with the public key sees it: rows of a table, files of a bucket. */
  async asStranger(url: URL, init: RequestInit, key: string): Promise<Response> {
    if (new Headers(init.headers).get('apikey') !== key) return json(401, { message: 'No key' });
    const table = /^\/rest\/v1\/([^/]+)$/.exec(url.pathname)?.[1] ?? '';
    const bucket = /^\/storage\/v1\/object\/list\/(.+)$/.exec(url.pathname)?.[1];
    const sql = bucket
      ? `select name from storage.objects where bucket_id = '${decodeURIComponent(bucket)}' limit 1`
      : `select * from public."${decodeURIComponent(table)}" limit 1`;
    try {
      return json(200, await this.as(null, sql));
    } catch (error) {
      return json(401, { message: error instanceof Error ? error.message : '' });
    }
  }

  attach(fake: FakeSupabase): void {
    fake.extra.push((call) => this.answer(call));
  }

  private async answer(call: FakeCall): Promise<Response | null> {
    const path = call.path.replace(/^\/v1\/projects\/[a-z]{20}/, '');
    try {
      if (path === '/database/migrations' && call.method === 'GET') {
        return json(
          200,
          this.migrations.map(({ version, name }) => ({ version, name })),
        );
      }
      if (path === '/database/migrations' && call.method === 'POST') {
        const { query, name } = call.body as { query: string; name: string };
        await this.migrate(query, name, call.headers.get('idempotency-key') ?? '');
        if (this.loseNextAnswer) {
          this.loseNextAnswer = false;
          return json(502, { message: 'Bad gateway' });
        }
        return json(200, {});
      }
      if (path === '/database/query/read-only' && call.method === 'POST') {
        const { query } = call.body as { query: string };
        await this.client.query('begin transaction read only');
        try {
          const { rows } = await this.client.query<Record<string, unknown>>(query);
          return json(201, rows);
        } finally {
          await this.client.query('rollback');
        }
      }
      if (path === '/database/query' && call.method === 'POST') {
        const { query, parameters } = call.body as { query: string; parameters?: unknown[] };
        // The test server has neither extension; their tables above stand in.
        if (/^create extension if not exists pg_(?:cron|net)\b/.test(query)) return json(201, []);
        const { rows } = await this.client.query<Record<string, unknown>>(query, parameters);
        return json(201, rows);
      }
      if (path === '/types/typescript') {
        const { rows } = await this.client.query<{ name: string }>(
          `select tablename as name from pg_tables where schemaname = 'public' order by 1`,
        );
        const tables = rows
          .map((row) => `${row.name}: { Row: Record<string, unknown> }`)
          .join('; ');
        return json(200, {
          types: `export type Database = { public: { Tables: { ${tables} }; Views: {}; Functions: {}; Enums: {}; CompositeTypes: {} } };\n`,
        });
      }
    } catch (error) {
      return json(400, {
        message: `Failed to run sql query: ERROR: ${error instanceof Error ? error.message : ''}`,
      });
    }
    return null;
  }
}
