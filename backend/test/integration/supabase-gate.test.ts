import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeSupabaseDatabase } from '../../src/integrations/supabase/fake-supabase-database.test-helper';
import {
  CATALOG_SQL,
  type Catalog,
  catalogProblems,
  fingerprint,
  openTables,
  parseCatalog,
  tableAccess,
  writingFunctions,
} from '../../src/integrations/supabase/gate/catalog';
import { checkDatabaseChange } from '../../src/integrations/supabase/gate/check-change';
import {
  openTablesFrom,
  withOpenTablesCheck,
} from '../../src/integrations/supabase/gate/open-tables-check';

const BOOKINGS = `
create table public.bookings (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  service text not null,
  at timestamptz not null default now()
);
alter table public.bookings enable row level security;
grant select, insert, update, delete on public.bookings to authenticated;
create policy "Own bookings" on public.bookings for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create index on public.bookings (user_id);

create table public.services (id bigint generated always as identity primary key, name text not null, published boolean not null default false);
alter table public.services enable row level security;
grant select on public.services to anon, authenticated;
create policy "Published services" on public.services for select to anon, authenticated using (published);

create table public.payments (id bigint primary key, amount int);
alter table public.payments enable row level security;
grant all on public.payments to service_role;
-- the last line is a comment`;

/** EXTERNAL-BACKEND-PLAN EB4.1: the gate against a real Postgres with Supabase's roles. */
describe('Supabase: the gate on a real database (EB4.1)', () => {
  let database: FakeSupabaseDatabase;
  const read = async (): Promise<Catalog> => {
    const { rows } = await database.client.query<Record<string, unknown>>(CATALOG_SQL);
    return parseCatalog(rows);
  };
  const run = (sql: string, known: string[] = []) =>
    database.migrate(withOpenTablesCheck(sql, known), 'change', randomUUID());

  beforeAll(async () => {
    database = await FakeSupabaseDatabase.create(process.env.DATABASE_URL!);
  });
  afterAll(() => database.destroy());

  it('runs a good change, and its rules hold for real visitors', async () => {
    const check = await checkDatabaseChange(BOOKINGS);
    expect(check).toEqual({
      refusals: [],
      risks: [],
      renames: false,
      droppedPolicies: [],
      grants: [
        {
          table: 'public.bookings',
          role: 'authenticated',
          rights: ['select', 'insert', 'update', 'delete'],
        },
        { table: 'public.services', role: 'anon', rights: ['select'] },
        { table: 'public.services', role: 'authenticated', rights: ['select'] },
      ],
      createdTables: ['bookings', 'services', 'payments'],
    });
    await run(BOOKINGS);
    const [ana, ben] = [randomUUID(), randomUUID()];
    await database.client.query(`insert into auth.users (id) values ('${ana}'), ('${ben}')`);
    await database.as(ana, `insert into bookings (service) values ('Pool')`);
    expect(await database.as(ana, 'select service from bookings')).toHaveLength(1);
    expect(await database.as(ben, 'select service from bookings')).toHaveLength(0);
    await expect(database.as(null, 'select * from bookings')).rejects.toThrow(/permission denied/);
    await expect(database.as(ana, 'select * from payments')).rejects.toThrow(/permission denied/);
  });

  it('says who can see what, from the database itself', async () => {
    const catalog = await read();
    expect(await tableAccess(catalog)).toEqual([
      { table: 'bookings', read: 'own', add: 'own', change: 'own', remove: 'own' },
      { table: 'payments', read: 'nobody', add: 'nobody', change: 'nobody', remove: 'nobody' },
      { table: 'services', read: 'some-anyone', add: 'nobody', change: 'nobody', remove: 'nobody' },
    ]);
    expect(await catalogProblems(catalog)).toEqual([]);
    const bookings = catalog.tables.find((row) => row.name === 'bookings')!;
    expect(bookings.columns).toContainEqual({
      name: 'service',
      type: 'text',
      required: true,
      key: false,
    });
    expect(bookings.columns[0]).toMatchObject({ name: 'id', key: true, required: false });
  });

  it.each([
    ['a table', 'create table public.leak (id int); grant select on public.leak to anon', 'leak'],
    [
      'one column of a table',
      'create table public.leak (id int, email text); grant select (email) on public.leak to authenticated',
      'leak',
    ],
    [
      'a view with its owner’s rights',
      'create view public.peek as select * from public.payments; grant select on public.peek to anon',
      'peek',
    ],
    [
      'a table through default rights',
      'alter default privileges in schema public grant select on tables to anon; create table public.leak (id int)',
      'leak',
    ],
  ])('takes the whole change back when it leaves %s open', async (_name, sql, table) => {
    const failed = await run(`create table public.fine (id int); ${sql}`).catch(
      (error: Error) => error.message,
    );
    expect(openTablesFrom(String(failed))).toBe(table);
    expect((await read()).tables.map((row) => row.name)).toEqual([
      'bookings',
      'payments',
      'services',
    ]);
  });

  it('lets a change through while something older is open, and keeps saying so', async () => {
    await database.client.query(
      'create table public.old (id int); grant all on public.old to anon',
    );
    const catalog = await read();
    expect(openTables(catalog)).toEqual(['old']);
    expect(await catalogProblems(catalog)).toMatchObject([{ key: 'open:old', blocks: true }]);
    await expect(run('create table public.fine (id int)')).rejects.toThrow(/orngpages_open/);
    await run('alter table public.old enable row level security', openTables(catalog));
    expect(openTables(await read())).toEqual([]);
    await database.client.query('drop table public.old');
  });

  it('notes what a yes was about: that table’s columns, rules and rights, not its rows', async () => {
    const before = fingerprint(await read(), ['public.bookings']);
    await database.client.query('analyze public.bookings');
    await run('create table private_note (id int)');
    expect(fingerprint(await read(), ['public.bookings'])).toBe(before);
    await run('alter table public.bookings add column note text');
    expect(fingerprint(await read(), ['public.bookings'])).not.toBe(before);
  });

  it('sees rules changed directly on Supabase', async () => {
    await database.client.query(
      `create policy "All" on public.services for delete to anon using (true);
      grant delete on public.services to anon;
      create policy "Meta" on public.bookings for select to authenticated using (raw() ->> 'user_metadata' is not null)`.replace(
        'raw()',
        'auth.jwt()',
      ),
    );
    const problems = await catalogProblems(await read());
    expect(problems.map((row) => [row.key, row.blocks])).toEqual([
      ['strangers:services', false],
      ['metadata:bookings', false],
    ]);
    const access = await tableAccess(await read());
    expect(access.find((row) => row.table === 'services')?.remove).toBe('anyone');
    // Postgres writes it back with casts; it still reads as every signed-in visitor.
    await database.client.query(
      `create policy "Role" on public.bookings for select using (auth.role() = 'authenticated')`,
    );
    expect((await tableAccess(await read()))[0]).toMatchObject({ read: 'signed-in' });
  });

  it('reads functions, triggers, buckets and which of them can write', async () => {
    await run(`create schema if not exists private;
      create function private.welcome() returns trigger language plpgsql security definer set search_path = '' as $$ begin return new; end $$;
      create trigger welcome after insert on auth.users for each row execute function private.welcome();
      create function public.total() returns bigint language sql stable as 'select count(*) from public.bookings';
      insert into storage.buckets (id, name, public) values ('photos', 'photos', true);`);
    const catalog = await read();
    expect(catalog.buckets).toEqual([{ id: 'photos', public: true }]);
    expect(catalog.functions).toEqual([
      expect.objectContaining({ name: 'welcome', definer: true, anon: false, writes: true }),
      expect.objectContaining({ name: 'total', definer: false, anon: true, writes: false }),
    ]);
    expect(catalog.triggers).toMatchObject([{ table: 'users', name: 'welcome' }]);
    expect(writingFunctions(catalog)).toEqual(['private.welcome']);
  });
});
