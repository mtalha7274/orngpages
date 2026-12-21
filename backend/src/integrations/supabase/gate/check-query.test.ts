import { describe, expect, it } from 'vitest';
import { checkQuery } from './check-query';
import { hideKeys, hidePersonal } from './hide';

describe('a question to the database (EB4.6)', () => {
  it.each([
    ['rows', 'select id, body from notes order by id desc;'],
    ['a comment at the end', 'select 1 -- done'],
    ['a common table', 'with n as (select * from public.notes) select count(*) from n'],
    ['the app’s own function', 'select public.total(1)'],
    ['what tables exist', 'select tablename from pg_tables'],
    ['the timers', 'select jobname, schedule from cron.job'],
    ['file names', 'select name from storage.objects'],
  ])('asks for %s', async (_name, sql) => {
    const check = await checkQuery(sql, 101);
    expect(check).toMatchObject({ ok: true });
    expect(check.ok && check.sql.endsWith('\n) as answer limit 101')).toBe(true);
  });

  it.each([
    ['two at once', 'select 1; select 2', /one SELECT/],
    ['a way out of the wrapping', 'select 1) as x; drop table notes; --', /valid SQL/],
    ['a change', 'delete from notes', /only reads/],
    ['a change inside', 'with d as (delete from notes returning *) select * from d', /only reads/],
    ['a new table', 'select * into copy from notes', /SELECT INTO/],
    ['a lock', 'select * from notes for update', /FOR UPDATE/],
    ['accounts', 'select email from auth.users', /accounts/],
    ['sessions, in a subquery', 'select (select count(*) from auth.sessions)', /accounts/],
    ['the keys', 'select * from vault.decrypted_secrets', /can't be read/],
    ['requests with their headers', 'select * from net.http_request_queue', /can't be read/],
    ['others’ statements', 'select * from pg_stat_activity', /can't be read/],
    ['the same by its full name', 'select * from extensions.pg_stat_statements', /can't be read/],
    ['the server’s files', `select pg_read_file('/etc/passwd')`, /can't be used/],
    ['settings', `select current_setting('app.settings.jwt_secret')`, /can't be used/],
    ['SQL in a text', `select query_to_xml('select 1', true, true, '')`, /can't be used/],
    [
      'SQL in a text, by statistics',
      `select * from ts_stat('select vector from x')`,
      /can't be used/,
    ],
    ['another server', `select dblink('host=x', 'select 1')`, /can't be used/],
    ['the internet', `select net.http_get('https://a.test')`, /can't be used/],
  ])('refuses %s', async (_name, sql, message) => {
    const check = await checkQuery(sql, 101);
    expect(check).toMatchObject({ ok: false, message: expect.stringMatching(message) });
  });
});

describe('what an AI reads (EB4.6)', () => {
  const key = ['sb', 'secret', 'a1B2'.repeat(6)].join('_');
  const jwt = [`eyJ${'a'.repeat(12)}`, 'b'.repeat(20), 'c'.repeat(20)].join('.');

  it('never a key', () => {
    expect(hideKeys(`x ${key} y ${jwt} Authorization: Bearer ${'q'.repeat(20)}`)).toBe(
      'x [key] y [key] Authorization: [key]',
    );
  });

  it.each([
    ['failed for ana.b+x@mail.example.com', 'failed for [email]'],
    [
      'GET /rest/v1/people?select=id&name=eq.Ana&limit=1',
      'GET /rest/v1/people?select=id&name=…&limit=1',
    ],
    ['Key (email)=(ana) already exists.', 'Key (email)=([value]) already exists.'],
    ['invalid input syntax for type uuid: "ana"', 'invalid input syntax for type uuid: "[value]"'],
    ['from 203.0.113.9 and 2001:db8:0:0:0:0:0:1', 'from [address] and [address]'],
    ['texted +49 170 1234567', 'texted [phone]'],
    ['texted (555) 010-0199', 'texted [phone]'],
    [
      'at 2026-12-21T10:20:30.123Z, booking 0190b2c4-1111-7222-8333-444455556666',
      'at 2026-12-21T10:20:30.123Z, booking 0190b2c4-1111-7222-8333-444455556666',
    ],
  ])('never who a visitor is: %s', (line, shown) => {
    expect(hidePersonal(line)).toBe(shown);
  });
});
