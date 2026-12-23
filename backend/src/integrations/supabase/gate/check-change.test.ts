import { describe, expect, it } from 'vitest';
import { checkDatabaseChange } from './check-change';

const NOTES = `create table public.notes (id bigint generated always as identity primary key, user_id uuid not null references auth.users(id) on delete cascade, body text);
alter table public.notes enable row level security;
grant select, insert, update, delete on public.notes to authenticated;`;
const OWN = `create policy "own" on public.notes for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);`;

async function refused(sql: string): Promise<string> {
  const { refusals } = await checkDatabaseChange(sql);
  return refusals.join('\n');
}
async function risks(sql: string): Promise<string[]> {
  const check = await checkDatabaseChange(sql);
  expect(check.refusals).toEqual([]);
  return check.risks.map((risk) => `${risk.kind}: ${risk.message}`);
}

describe('changes that just run', () => {
  it.each([
    ['a table with rules', `${NOTES}\n${OWN}`],
    [
      'a table only functions use',
      `create table public.orders_log (id bigint primary key); alter table public.orders_log enable row level security; grant all on public.orders_log to service_role;`,
    ],
    ['a new column', `alter table public.notes add column pinned boolean not null default false`],
    [
      'a new column, filled',
      `alter table public.notes add column slug text; update public.notes set slug = lower(body)`,
    ],
    ['filling empty cells', `update public.notes set body = '' where body is null`],
    ['a wider type', `alter table public.notes alter column body type text`],
    ['an index', `create index on public.notes (user_id)`],
    [
      'a view with its visitor’s rights',
      `create view public.mine with (security_invoker = true) as select * from public.notes`,
    ],
    [
      'published rows for everyone',
      `create policy "read" on public.posts for select to anon, authenticated using (published = true)`,
    ],
    [
      'a private bucket and its rule',
      `insert into storage.buckets (id, name, public) values ('papers', 'papers', false); create policy "own files" on storage.objects for all to authenticated using (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text)`,
    ],
    [
      'a schedule calling its own function',
      `create extension if not exists pg_cron; select cron.schedule('tidy', '0 3 * * *', 'select public.tidy()')`,
    ],
    ['live updates', `alter publication supabase_realtime add table public.notes`],
    [
      'a function with its caller’s rights',
      `create function public.total(p uuid) returns bigint language plpgsql stable as $$ declare n bigint; begin select count(*) into n from public.notes where user_id = p; if n > 5 then n := 5; end if; return n; end $$`,
    ],
    ['dropping a table made in the same change', `${NOTES}\n${OWN}\ndrop table public.notes`],
    ['taking rights away', `revoke all on public.notes from anon`],
  ])('%s', async (_name, sql) => {
    expect(await risks(sql)).toEqual([]);
  });

  it('names the tables it makes', async () => {
    expect((await checkDatabaseChange(`${NOTES}\n${OWN}`)).createdTables).toEqual(['notes']);
  });
});

describe('changes that never run', () => {
  it.each([
    ['nothing', ' -- just a note', /no SQL/],
    ['bad SQL', 'create tabel x ()', /line 1/],
    [
      'no rules at all',
      'create table public.a (id int)',
      /row level security and a grant and a policy/,
    ],
    ['no policy', NOTES, /needs a policy/],
    [
      'no RLS',
      `create table a (id int); grant select on a to anon; create policy p on a for select using (id = 1)`,
      /needs row level security/,
    ],
    ['RLS off', 'alter table public.notes disable row level security', /stays on/],
    ['DO', `do $$ begin execute 'drop table x'; end $$`, /DO blocks/],
    ['transactions', 'begin; commit', /BEGIN/],
    ['set role', 'set role postgres', /SET/],
    ['copy', `copy public.notes to program 'curl x'`, /COPY/],
    [
      'reading users',
      `create view public.people with (security_invoker) as select email from auth.users`,
      /auth\.users/,
    ],
    ['copying users', `insert into public.people select id, email from auth.users`, /auth\.users/],
    ['deleting users', `delete from auth.users`, /belongs to Supabase/],
    ['changing auth', `alter table auth.users add column x int`, /belongs to Supabase/],
    ['the vault', `select * from vault.decrypted_secrets`, /query_database/],
    [
      'the vault in a function',
      `create function public.k() returns text language sql as $$ select decrypted_secret from vault.decrypted_secrets $$`,
      /vault/,
    ],
    [
      'a view without the option',
      `create view public.v as select * from public.notes`,
      /security_invoker/,
    ],
    [
      'a view that turns it off',
      `create view public.v with (security_invoker = false) as select 1`,
      /security_invoker/,
    ],
    [
      'turning it off later',
      `alter view public.v set (security_invoker = false)`,
      /security_invoker/,
    ],
    ['resetting it', `alter view public.v reset (security_invoker)`, /create or replace view/],
    [
      'a public materialized view',
      `create materialized view public.v as select * from public.notes`,
      /private/,
    ],
    ['create table as', `create table public.c as select * from public.notes`, /Create the table/],
    ['select into', `select * into public.c from public.notes`, /./],
    ['all rights', `grant all on public.notes to anon`, /Name them/],
    ['all tables', `grant select on all tables in schema public to anon`, /table by table/],
    [
      'default rights',
      `alter default privileges in schema public grant select on tables to anon`,
      /Default rights/,
    ],
    ['truncate right', `grant truncate on public.notes to authenticated`, /Name them/],
    ['role membership', `grant service_role to anon`, /Roles/],
    ['new role', `create role boss login password 'x'`, /Roles/],
    ['schema exposed', `grant usage on schema vault to anon`, /schemas/],
    ['owner', `alter table public.notes owner to anon`, /isn't allowed/],
    ['moving out of private', `alter table private.keys set schema public`, /another schema/],
    [
      'definer without a path',
      `create function public.f() returns int language sql security definer as 'select 1'`,
      /search_path/,
    ],
    [
      'a definer any visitor could call, that never looks at who',
      `create function public.f() returns int language sql security definer set search_path = '' as 'select 1'`,
      /never looks at who is calling.*revoke execute on function public\.f\(\) from/s,
    ],
    [
      'the same, closed for strangers only',
      `create function public.f(a uuid) returns int language sql security definer set search_path = '' as 'select 1'; revoke execute on function public.f(uuid) from public, anon`,
      /never looks at who is calling/,
    ],
    [
      'the same, with another one of its name closed',
      `create function public.f(a uuid) returns int language sql security definer set search_path = '' as 'select 1'; revoke execute on function public.f(int) from public, anon, authenticated`,
      /never looks at who is calling/,
    ],
    [
      'the same, closed before it’s made',
      `revoke execute on function public.f() from public, anon, authenticated; drop function public.f(); create function public.f() returns int language sql security definer set search_path = '' as 'select 1'`,
      /never looks at who is calling/,
    ],
    [
      'the same, closed and given back',
      `create function public.f() returns int language sql security definer set search_path = '' as 'select 1'; revoke execute on function public.f() from public, anon, authenticated; grant execute on function public.f() to authenticated`,
      /never looks at who is calling/,
    ],
    ['who a rule is for, on its own', 'alter policy p on public.notes to anon', /whole rule again/],
    ['truncate that spreads', 'truncate public.notes cascade', /CASCADE/],
    ['definer switched on later', `alter function public.f() security definer`, /whole function/],
    [
      'dynamic SQL',
      `create function public.f(q text) returns void language plpgsql as $$ begin execute q; end $$`,
      /EXECUTE/,
    ],
    [
      'dynamic return',
      `create function public.f(q text) returns setof int language plpgsql as $$ begin return query execute q; end $$`,
      /EXECUTE/,
    ],
    [
      'dynamic loop',
      `create function public.f(q text) returns void language plpgsql as $$ declare r record; begin for r in execute q loop null; end loop; end $$`,
      /EXECUTE/,
    ],
    [
      'tables changed in a body',
      `create function public.f() returns void language sql as $$ drop table public.notes $$`,
      /read and write rows/,
    ],
    [
      'grants in a body',
      `create function public.f() returns void language plpgsql as $$ begin grant select on public.notes to anon; end $$`,
      /read and write rows/,
    ],
    [
      'another language',
      `create function public.f() returns int language plpython3u as 'return 1'`,
      /sql or plpgsql/,
    ],
    [
      'the network',
      `create function public.f() returns bigint language sql as $$ select net.http_post('https://a.test') $$`,
      /internet/,
    ],
    [
      'the network, on a schedule',
      `select cron.schedule('x', '* * * * *', $$ select net.http_get('https://a.test') $$)`,
      /internet/,
    ],
    [
      'a schedule nobody can read',
      `select cron.schedule('x', '* * * * *', 'drop ' || 'table a')`,
      /three texts/,
    ],
    [
      'a schedule that drops',
      `select cron.schedule('x', '* * * * *', 'drop table a')`,
      /read and write rows/,
    ],
    [
      'another database',
      `select cron.schedule_in_database('x', '* * * * *', 'select 1', 'postgres')`,
      /query_database/,
    ],
    [
      'reading files',
      `create function public.f() returns text language sql as $$ select pg_read_file('/etc/passwd') $$`,
      /can't be used/,
    ],
    [
      'a hidden query runner',
      `create function public.f() returns xml language sql as $$ select query_to_xml('select 1', true, true, '') $$`,
      /can't be used/,
    ],
    [
      'a policy on editable data',
      `create policy p on public.notes using ((auth.jwt() -> 'user_metadata' ->> 'role') = 'admin')`,
      /user_metadata/,
    ],
    [
      'a policy for another role',
      `create policy p on public.notes to postgres using (true)`,
      /not postgres/,
    ],
    ['a policy on users', `create policy p on auth.users using (true)`, /belongs to Supabase/],
    ['cascade', `drop function public.f() cascade`, /CASCADE/],
    ['a schema', `drop schema public cascade`, /can't be dropped/],
    ['files deleted in SQL', `delete from storage.objects`, /Storage/],
    [
      'files written in SQL',
      `insert into storage.objects (name) values ('x')`,
      /belongs to Supabase/,
    ],
    ['an unknown extension', `create extension plpython3u`, /plpython3u/],
    [
      'catalog reads',
      `create function public.f() returns bigint language sql as $$ select count(*) from pg_authid $$`,
      /pg_authid/,
    ],
    ['catalog writes', `update pg_class set relname = 'x'`, /belongs to Supabase|Postgres' own/],
    [
      'everything live',
      `alter publication supabase_realtime add tables in schema public`,
      /by name/,
    ],
    ['all live', `create publication p for all tables`, /isn't allowed/],
    ['rules', `create rule r as on insert to public.notes do instead nothing`, /trigger/],
    [
      'an event trigger',
      `create event trigger e on ddl_command_end execute function public.f()`,
      /isn't allowed/,
    ],
    ['stopping triggers', `alter table public.notes disable trigger all`, /isn't allowed/],
    [
      'a foreign key into storage',
      `alter table public.notes add column f uuid references storage.objects(id)`,
      /belongs to Supabase/,
    ],
    ['system settings', `alter system set wal_level = 'x'`, /isn't allowed/],
    [
      'a user copied through a default',
      `alter table public.notes add column e text default (pg_read_file('x'))`,
      /can't be used/,
    ],
    [
      'a write inside a select',
      `with x as (delete from public.notes returning *) select * from x`,
      /query_database/,
    ],
  ])('%s', async (_name, sql, reason) => {
    expect(await refused(sql)).toMatch(reason);
  });

  it('finds the bad one among good ones, after a semicolon in a text', async () => {
    expect(
      await refused(
        `${NOTES}\n${OWN}\ninsert into notes (body) values ('a;b'); drop schema public;`,
      ),
    ).toMatch(/can't be dropped/);
  });
});

describe('what a function body reaches', () => {
  it.each([
    ['delete from auth.users where id = auth.uid()'],
    ["update auth.users set email = 'x'"],
    ['insert into storage.objects (name) values (1)'],
    ['select id from public.a union select id from auth.users'],
    ['with x as (select * from auth.users) select 1 from x'],
  ])('%s', async (body) => {
    expect(
      await refused(`create function public.f() returns void language sql as $$ ${body} $$`),
    ).toMatch(/can't be read here/);
    expect(
      await refused(
        `create function public.f() returns void language plpgsql as $$ begin perform 1; if true then ${body.replace(/^select/, 'perform')}; end if; end $$`,
      ),
    ).toMatch(/can't be read here|can't be read:/);
  });

  it('asks when the change runs a function that can write', async () => {
    const sql = 'insert into public.log (n) select public.tidy()';
    expect(await risks(sql)).toEqual([]);
    const check = await checkDatabaseChange(sql, { writingFunctions: ['public.tidy'] });
    expect(check.risks[0]?.message).toMatch(/^Runs the function tidy now/);
    expect(
      await risks(
        `create function public.wipe() returns int language sql as 'delete from public.notes returning 1'; ${sql.replace('tidy', 'wipe')}`,
      ),
    ).toHaveLength(1);
  });
});

describe('changes the owner hears about (whether they are asked depends on the data: supabase-changes.test.ts)', () => {
  it.each([
    [
      'a table gone',
      'drop table public.notes',
      /^data-loss: Deletes the table notes and everything/,
    ],
    [
      'a column gone',
      'alter table public.notes drop column body',
      /^data-loss: Deletes the column body/,
    ],
    [
      'a narrower type',
      'alter table public.notes alter column body type varchar(3)',
      /^data-loss: Changes the type/,
    ],
    ['rows gone', 'delete from public.notes', /^data-loss: Deletes every row/],
    ['some rows gone', 'delete from public.notes where id = 1', /^data-loss: Deletes some rows/],
    ['emptied', 'truncate public.notes', /^data-loss: Deletes every row/],
    [
      'overwritten',
      `update public.notes set body = 'x'`,
      /^data-loss: Overwrites body in every row/,
    ],
    [
      'a delete in a CTE',
      `with x as (delete from public.notes returning id) insert into public.old select id from x`,
      /^data-loss: Deletes every row in notes/,
    ],
    [
      'an upsert',
      `insert into public.notes (id, body) values (1, 'a') on conflict (id) do update set body = excluded.body`,
      /^data-loss: Overwrites rows/,
    ],
    [
      'open reads',
      `create policy p on public.notes for select using (true)`,
      /^open: Anyone, signed in or not, can see all rows in notes/,
    ],
    [
      'open to visitors',
      `create policy p on public.notes for select to authenticated using (true)`,
      /^open: Every signed-in visitor can see all/,
    ],
    [
      'open in other words',
      `create policy p on public.notes for select to authenticated using ((select auth.uid()) is not null)`,
      /^open: Every signed-in/,
    ],
    [
      'the role check',
      `create policy p on public.notes for select using (auth.role() = 'authenticated')`,
      /^open: Every signed-in/,
    ],
    [
      'one or true',
      `create policy p on public.notes for select using (user_id = auth.uid() or 1 = 1)`,
      /^open: Anyone/,
    ],
    [
      'anyone deletes',
      `create policy p on public.notes for delete to anon using (body = 'x')`,
      /^open: Anyone, signed in or not, can delete/,
    ],
    [
      'anyone adds',
      `create policy p on public.leads for insert to anon with check (true)`,
      /^open: Anyone, signed in or not, can add/,
    ],
    [
      'a public bucket',
      `insert into storage.buckets (id, name, public) values ('p', 'p', true)`,
      /^open: Anyone with the link/,
    ],
    [
      'a bucket made public',
      `update storage.buckets set public = true where id = 'p'`,
      /^open: Anyone with the link/,
    ],
    [
      'a bucket’s files for all',
      `create policy p on storage.objects for select using (bucket_id = 'p')`,
      /^open: Anyone, signed in or not, can see all files/,
    ],
    [
      'full rights, for the visitor asking',
      `create function public.f() returns bigint language sql stable security definer set search_path = '' as 'select count(*) from public.notes where user_id = auth.uid()'`,
      /^full-rights: .*Visitors can call it; it looks at who they are/,
    ],
    [
      'full rights, checked in plpgsql',
      `create function public.f() returns void language plpgsql security definer set search_path = '' as $$ begin if (select auth.uid()) is null then raise exception 'no'; end if; end $$`,
      /^full-rights: .*it looks at who they are/,
    ],
    [
      'full rights, closed',
      `create function public.f(a uuid, b integer[]) returns int language sql security definer set search_path = '' as 'select 1'; revoke execute on function public.f(uuid, int[]) from public, anon, authenticated; grant execute on function public.f(uuid, int[]) to service_role`,
      /^full-rights: .*Visitors can’t call it/,
    ],
    [
      'a table dropped and made again',
      `drop table public.notes; ${NOTES} ${OWN}`,
      /^data-loss: Deletes the table notes/,
    ],
    [
      'a column dropped and added again',
      'alter table public.notes add column body text, drop column body',
      /^data-loss: Deletes the column body/,
    ],
    [
      'a new table that took an old one’s name',
      `${NOTES} ${OWN} alter table public.notes rename to n2; alter table public.old rename to notes; drop table public.notes`,
      /^data-loss: Deletes the table notes/,
    ],
    [
      'a function that writes, on a schedule',
      `create function public.tidy() returns void language sql as 'delete from public.notes'; select cron.schedule('x', '0 0 * * *', 'select public.tidy()')`,
      /^data-loss: On a schedule \(x\), runs the function tidy/,
    ],
    [
      'a table that may be there already',
      `create table if not exists public.notes (id int); alter table public.notes enable row level security; grant all on public.notes to service_role; drop table public.notes`,
      /^data-loss: Deletes the table notes/,
    ],
    [
      'full rights on sign-up',
      `create function private.f() returns trigger language plpgsql security definer set search_path = '' as $$ begin insert into public.profiles (user_id) values (new.id); return new; end $$; create trigger t after insert on auth.users for each row execute function private.f()`,
      /^full-rights: .*on its own/,
    ],
    [
      'deleting on a schedule',
      `select cron.schedule('x', '0 0 * * *', 'delete from public.notes')`,
      /^data-loss: On a schedule/,
    ],
  ])('%s', async (_name, sql, risk) => {
    const found = await risks(sql);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(risk);
  });

  it('knows which bucket, which rights and which grants', async () => {
    const files = await checkDatabaseChange(
      `create policy p on storage.objects for select using (bucket_id = 'p' and true); create policy q on storage.objects for select using (bucket_id = 'p' or true); update storage.buckets set public = true where id = 'x'`,
    );
    expect(files.risks.map((risk) => risk.bucket)).toEqual(['p', '*', 'x']);
    const { risks: found, grants } = await checkDatabaseChange(
      `create policy p on public.notes for all to authenticated using (true); grant select, update on public.notes to anon`,
    );
    expect(found.map((risk) => risk.opens)).toEqual([
      { rights: ['select'], to: 'signed-in' },
      { rights: ['update', 'delete'], to: 'signed-in' },
    ]);
    expect(grants).toEqual([{ table: 'public.notes', role: 'anon', rights: ['select', 'update'] }]);
  });

  it('doesn’t let an older function with full rights be opened unread', async () => {
    const sql = 'grant execute on function public.f() to authenticated';
    expect((await checkDatabaseChange(sql)).refusals).toEqual([]);
    const { refusals } = await checkDatabaseChange(sql, { fullRightsFunctions: ['public.f'] });
    expect(refusals.join()).toMatch(/write the whole function again/);
  });
});
