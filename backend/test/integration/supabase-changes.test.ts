import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BackendChangeEntity, ProjectLogEntryEntity } from '../../src/database/entities';
import {
  BackendNotReady,
  ChangeRefused,
  SupabaseChangesService,
} from '../../src/integrations/supabase/supabase-changes.service';
import { SupabaseDatabaseService } from '../../src/integrations/supabase/supabase-database.service';
import { signUpVerified } from './sign-up';
import { NOTES_TABLE, SupabaseWorld } from './supabase-world';

/**
 * EXTERNAL-BACKEND-PLAN EB4.2, EB4.3: a change to an owner's database from the AI's call to the yes, against the real
 * api and a real Postgres standing in for the Supabase project.
 */
describe('Supabase: changing the database (EB4.2, EB4.3)', () => {
  let world: SupabaseWorld;
  let changes: SupabaseChangesService;

  beforeAll(async () => {
    world = await SupabaseWorld.start();
    changes = world.get(SupabaseChangesService);
  });
  beforeEach(() => world.connected());
  afterEach(() => world.clear());
  afterAll(() => world.stop());

  const change = (sql: string, name = 'add_notes', summary = 'Notes people keep') =>
    world
      .get(SupabaseDatabaseService)
      .change(world.project, { name, summary, sql, rollback: null }, world.writer);

  /** Notes somebody wrote: something to lose. */
  const addNotes = async (count = 2) => {
    await change(NOTES_TABLE);
    await world.database.client.query(
      `insert into public.notes (user_id, body) select gen_random_uuid(), 'x' from generate_series(1, ${count})`,
    );
  };

  it('runs a safe change at once and keeps it in the project, with the types', async () => {
    const result = await change(NOTES_TABLE);
    expect(result.change).toMatchObject({ status: 'applied', saved: true, risks: [] });
    expect(result.access).toEqual([
      { table: 'notes', read: 'own', add: 'own', change: 'own', remove: 'own' },
    ]);
    expect(result.problems).toEqual([]);
    const now = await world.files();
    const [version] = world.database.migrations;
    expect(now.get(`supabase/migrations/${version!.version}_add_notes.sql`)).toBe(
      `${NOTES_TABLE}\n`,
    );
    expect(now.get('src/lib/database.types.ts')).toContain('notes:');
    // The check of ours that ran with it isn't the owner's to keep.
    expect(version!.query).toContain('orngpages_open_tables');
  });

  it('runs the same change once, however often it is sent', async () => {
    const sql = `${NOTES_TABLE}\ninsert into public.notes (user_id, body) values ('${randomUUID()}', 'a')`;
    const first = await change(sql);
    const [second, third] = await Promise.all([change(sql), change(sql)]);
    expect([second.change.id, third.change.id]).toEqual([first.change.id, first.change.id]);
    expect(world.database.migrations).toHaveLength(1);
  });

  it('refuses a table without rules before anything reaches Supabase', async () => {
    await expect(change('create table public.a (id int)')).rejects.toThrow(ChangeRefused);
    await expect(change('create table public.a (id int)')).rejects.toThrow(/row level security/);
    expect(world.fake.count('POST', /migrations/)).toBe(0);
    expect(await world.db.getRepository(BackendChangeEntity).count()).toBe(0);
  });

  it('says what Postgres said when a change fails, and lets it be sent again', async () => {
    const bad = 'alter table public.nothing add column a int';
    const first = await change(bad);
    expect(first.change.status).toBe('failed');
    expect(first.change.error).toMatch(/nothing was changed.*does not exist/);
    const again = await change(bad);
    expect(again.change.id).not.toBe(first.change.id);
  });

  it('asks the owner about a risky change, with the rows at stake, and runs it on a yes', async () => {
    await addNotes(214);
    const asked = await change('drop table public.notes', 'drop_notes', 'Remove the notes');
    expect(asked.change).toMatchObject({
      status: 'waiting',
      risks: ['Deletes the table notes and everything in it. It has 214 rows now.'],
    });
    // Sent again while it waits: one question, not two.
    expect((await change('drop table public.notes', 'drop_notes')).change.id).toBe(asked.change.id);
    const cards = await world.db.getRepository(ProjectLogEntryEntity).findBy({ kind: 'CARD' });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.data).toMatchObject({ card: 'approval', changeId: asked.change.id });

    const { body } = await world.answer(await world.waiting(), true).expect(200);
    expect(body).toMatchObject({ status: 'applied', error: null });
    const { rows } = await world.database.client.query(
      `select to_regclass('public.notes') as gone`,
    );
    expect(rows[0].gone).toBeNull();
    // The AI hears it in its next result.
    const said = await world.db
      .getRepository(ProjectLogEntryEntity)
      .findOneByOrFail({ kind: 'ANSWER' });
    expect(said).toMatchObject({ author: 'OWNER', text: 'Yes: Remove the notes\n\nIt’s done.' });
    await world.answer(body, true).expect(409);
  });

  it('asks nobody while nothing that is there can be lost or opened (EB6.11)', async () => {
    await change(NOTES_TABLE);
    const runs = async (sql: string, name: string) => {
      const { change: ran } = await change(sql, name);
      expect([name, ran.status, ran.error]).toEqual([name, 'applied', null]);
      return ran.risks;
    };
    // Empty, so far.
    expect(await runs('alter table public.notes drop column body', 'drop_body')).toEqual([
      'Deletes the column body and everything in it from notes. It’s empty now.',
    ]);
    await runs(
      `grant select on public.notes to anon; create policy "All" on public.notes for select to anon using (true)`,
      'open_notes',
    );
    await runs(
      `create function private.mark() returns trigger language plpgsql security definer set search_path = '' as $$ begin return new; end $$; create trigger mark before insert on public.notes for each row execute function private.mark()`.replace(
        'create function',
        'create schema if not exists private; create function',
      ),
      'mark_notes',
    );
    await runs(
      `insert into storage.buckets (id, name, public) values ('faces', 'faces', true); create policy "Faces" on storage.objects for select using (bucket_id = 'faces')`,
      'add_faces',
    );
    await runs('drop table public.notes; drop function private.mark()', 'drop_notes');
    expect(await world.waiting()).toBeUndefined();
  });

  it('asks once rows are there: to open them, to rename and drop, in every way of saying it', async () => {
    await addNotes();
    await world.database.client.query(
      `create policy "Read" on public.notes for select to anon using (true)`,
    );
    const asks = async (sql: string, name: string) => {
      const { change: asked } = await change(sql, name);
      expect([name, asked.status]).toEqual([name, 'waiting']);
      return asked.risks[0];
    };
    expect(
      await asks(
        `create policy "All" on public.notes for select to authenticated using (true)`,
        'open_to_members',
      ),
    ).toBe('Every signed-in visitor can see all rows in notes. It has 2 rows now.');
    // The rule was there; the right alone opens it.
    expect(await asks('grant select on public.notes to anon', 'grant_strangers')).toBe(
      'Anyone, signed in or not, can see all rows in notes. It has 2 rows now.',
    );
    await asks(
      `alter table public.notes rename to old_notes; drop table public.old_notes`,
      'swap_notes',
    );
    await asks(
      `create table if not exists public.notes (id int); alter table public.notes enable row level security; grant all on public.notes to service_role; drop table public.notes`,
      'make_and_drop',
    );
    await asks(`select cron.schedule('tidy', '0 3 * * *', 'delete from public.notes')`, 'tidy');
  });

  it('asks before taking away a rule that hid rows, not before letting visitors add some', async () => {
    await addNotes();
    await world.database.client.query(
      `create policy "Read" on public.notes for select to anon using (true); grant select on public.notes to anon; create policy "Only mornings" on public.notes as restrictive for select using (extract(hour from now()) < 12)`,
    );
    const { change: asked } = await change(
      'drop policy "Only mornings" on public.notes',
      'all_day',
    );
    expect(asked.status).toBe('waiting');
    expect(asked.risks[0]).toMatch(/^Takes away the rule “Only mornings”/);
    // Adding shows nobody what's there.
    expect(
      (
        await change(
          `create policy "Add" on public.notes for insert to anon with check (true)`,
          'strangers_add',
        )
      ).change.status,
    ).toBe('applied');
  });

  it('asks before opening a bucket with files in it, and not again for the same rule', async () => {
    await world.database.client.query(
      `insert into storage.buckets (id, name) values ('papers', 'papers'), ('faces', 'faces'); insert into storage.objects (bucket_id, name) values ('papers', 'a.pdf')`,
    );
    const open = (bucket: string) =>
      change(`update storage.buckets set public = true where id = '${bucket}'`, `open_${bucket}`);
    expect((await open('faces')).change.status).toBe('applied');
    expect((await open('papers')).change.status).toBe('waiting');
    await addNotes();
    await world.database.client.query(
      `grant select on public.notes to anon; create policy "Read" on public.notes for select to anon using (true)`,
    );
    const again = await change(
      `drop policy "Read" on public.notes; create policy "Everyone reads" on public.notes for select to anon using (true)`,
      'rename_rule',
    );
    expect(again.change.status).toBe('applied');
  });

  it('asks the owner about all of it when someone else’s AI sends it', async () => {
    const { change: asked } = await world.get(SupabaseDatabaseService).change(
      world.project,
      {
        name: 'add_faces',
        summary: 'Faces for everyone',
        sql: `insert into storage.buckets (id, name, public) values ('faces', 'faces', true)`,
        rollback: null,
      },
      { ...world.writer, actorUserId: world.project.userId },
    );
    expect(asked.status).toBe('waiting');
  });

  it('changes nothing on a no, and does not ask the same thing again', async () => {
    await addNotes();
    await change('delete from public.notes', 'clear_notes', 'Empty the notes');
    const { body } = await world.answer(await world.waiting(), false).expect(200);
    expect(body.status).toBe('declined');
    expect((await change('delete from public.notes', 'clear_notes')).change.status).toBe(
      'declined',
    );
    expect(world.database.migrations).toHaveLength(1);
  });

  it('takes a yes only for what was shown, from the owner', async () => {
    await addNotes();
    await change('truncate public.notes', 'clear_notes');
    const row = await world.waiting();
    await world.answer({ ...row, sha256: 'a'.repeat(64) }, true).expect(409);
    const { accessToken: stranger } = await signUpVerified(world.testApp, 'stranger@example.com');
    await world.answer(row, true, stranger).expect(404);
    expect(world.database.migrations).toHaveLength(1);
  });

  it('does not run a yes when the table changed since it was asked', async () => {
    await addNotes();
    await change('alter table public.notes drop column body', 'drop_body', 'Drop the text');
    await world.database.client.query('alter table public.notes add column title text');
    const { body } = await world.answer(await world.waiting(), true).expect(200);
    expect(body).toMatchObject({ status: 'expired' });
    expect(body.error).toMatch(/changed since/);
    // It can be asked again, about the table as it is now.
    const again = await change('alter table public.notes drop column body', 'drop_body');
    expect(again.change.status).toBe('waiting');
  });

  it('ends a question nobody answered in a day', async () => {
    await addNotes();
    await change('truncate public.notes', 'clear_notes');
    const row = await world.waiting();
    await world.db.query(
      `UPDATE backend_changes SET "expiresAt" = now() - interval '1 minute' WHERE status = 'waiting'`,
    );
    await world.answer(row, true).expect(409);
    await changes.settle();
    const saved = await world.db.getRepository(BackendChangeEntity).findOneByOrFail({ id: row.id });
    expect(saved.status).toBe('expired');
    const card = await world.db
      .getRepository(ProjectLogEntryEntity)
      .findOneByOrFail({ kind: 'CARD' });
    expect(card.data.answer).toBe('expired');
  });

  it('reads Supabase’s history only once there is one', async () => {
    const history = () =>
      world.fake.calls
        .filter((call) => call.path.endsWith('/database/migrations'))
        .map((call) => call.method);
    expect((await change(NOTES_TABLE)).change.status).toBe('applied');
    // The first change made it: nothing asked for it before (each ask left an error in the owner's log).
    expect(history()[0]).toBe('POST');
    const before = history().length;
    const next = await change('alter table public.notes add column at date', 'add_date');
    expect(next.change.status).toBe('applied');
    expect(history().slice(before)[0]).toBe('GET');
  });

  it('never sends a change again when Supabase’s answer is lost, and the job finishes one that ran late', async () => {
    // Supabase runs the same key again, so a lost answer is settled by its history, never by a second send.
    world.database.loseNextAnswer = true;
    const lost = await change(NOTES_TABLE);
    expect(lost.change.status).toBe('applied');
    expect(world.database.sent).toBe(1);
    expect(world.database.migrations).toHaveLength(1);

    // The answer lost while it was still running: we can't tell yet, and nothing is sent again.
    const sent: { query: string; name: string; key: string }[] = [];
    world.fake.before = (call) => {
      if (call.method !== 'POST' || !call.path.endsWith('/migrations') || sent.length > 0) return;
      const { query, name } = call.body as { query: string; name: string };
      sent.push({ query, name, key: call.headers.get('idempotency-key')! });
      world.fake.next.push(new Response('{}', { status: 502 }));
    };
    const unsure = await change('alter table public.notes add column at date', 'add_date');
    expect(unsure.change.status).toBe('running');
    expect(world.database.sent).toBe(1);
    // It finishes after all.
    const [first] = sent;
    expect(sent).toHaveLength(1);
    await world.database.migrate(first!.query, first!.name, first!.key);
    await world.age(10);
    await changes.settle();
    const row = await world.db
      .getRepository(BackendChangeEntity)
      .findOneByOrFail({ name: 'add_date' });
    expect(row).toMatchObject({ status: 'applied', saved: true });
    expect(world.database.sent).toBe(2);
    expect(
      [...(await world.files()).keys()].filter((path) => path.endsWith('_add_date.sql')),
    ).toHaveLength(1);
  });

  it('says so when a change never reached Supabase', async () => {
    world.fake.before = (call) => {
      if (call.method === 'POST' && call.path.endsWith('/migrations')) {
        world.fake.next.push(new Response('{}', { status: 502 }));
      }
    };
    expect((await change(NOTES_TABLE)).change.status).toBe('running');
    await world.age(10);
    await changes.settle();
    const row = await world.db.getRepository(BackendChangeEntity).findOneByOrFail({});
    expect(row).toMatchObject({ status: 'failed', error: 'Supabase didn’t run it.' });
  });

  it('works only while connected, and ends open questions on a disconnect', async () => {
    await addNotes();
    await change('truncate public.notes', 'clear_notes');
    await world.api().delete(world.base()).expect(204);
    const row = await world.db
      .getRepository(BackendChangeEntity)
      .findOneByOrFail({ name: 'clear_notes' });
    expect(row.status).toBe('expired');
    await expect(change(NOTES_TABLE, 'other')).rejects.toThrow(BackendNotReady);
    // What ran stays as files: it's the owner's work.
    expect([...(await world.files()).keys()].some((path) => path.endsWith('_add_notes.sql'))).toBe(
      true,
    );
  });
});
