import type { Client } from '@modelcontextprotocol/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProjectEntity, ProjectLogEntryEntity, UserEntity } from '../../src/database/entities';
import { SupabaseBackendService } from '../../src/integrations/supabase/supabase-backend.service';
import { SupabaseSignInService } from '../../src/integrations/supabase/supabase-sign-in.service';
import { BACKEND_CARD_URI } from '../../src/mcp/server/cards';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { NOTES_TABLE, SupabaseWorld } from './supabase-world';

/** EXTERNAL-BACKEND-PLAN EB4: an owner's AI builds their backend, over MCP, as Claude does. */
describe('the Supabase tools (EB4)', () => {
  let world: SupabaseWorld;
  let ai: Client;

  const TOOLS = ['get_backend', 'change_database', 'query_database', 'deploy_function'];
  const BASE_SCOPES = ['projects:read', 'projects:write'];

  const connectAi = async (
    scopes = [...BASE_SCOPES, 'contacts:read'],
    openPage?: Parameters<typeof mcpClient>[3],
  ) => {
    const { tokens } = await connect(
      world.testApp.app,
      { id: world.project.userId },
      { allProjects: true, scopes },
    );
    return mcpClient(world.testApp.app, tokens.access_token, 'modern', openPage);
  };
  const call = (name: string, args: Record<string, unknown> = {}, client = ai) =>
    callTool(client, name, { projectId: world.project.id, ...args });
  const addNotes = () =>
    call('change_database', {
      name: 'add_notes',
      summary: 'A place for each visitor’s notes',
      sql: NOTES_TABLE,
    });

  beforeAll(async () => {
    world = await SupabaseWorld.start();
  });
  beforeEach(async () => {
    await world.connected();
    ai = await connectAi();
  });
  afterEach(async () => {
    await ai.close();
    await world.clear();
  });
  afterAll(async () => {
    await world.stop();
  });

  it('is there only for accounts with the feature', async () => {
    expect((await ai.listTools()).tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(TOOLS),
    );
    expect(ai.getInstructions()).toContain('Supabase');
    await world.db.getRepository(UserEntity).update({ id: world.project.userId }, { features: [] });
    const without = await connectAi();
    const listed = await without.listTools();
    expect(listed.tools.map((tool) => tool.name)).not.toEqual(expect.arrayContaining(TOOLS));
    expect(JSON.stringify(listed.tools)).not.toContain('upabase');
    expect(without.getInstructions()).not.toContain('Supabase');
    await without.close();
    // A client that listed the tools before it was switched off.
    expect((await call('get_backend').catch(() => ({ isError: true }))).isError).toBe(true);
  });

  it('gives the owner’s link when nothing is connected, and says what to do with every tool', async () => {
    const other = await world.addProject('Plain');
    const state = await call('get_backend', { projectId: other.id });
    expect(state.body).toMatchObject({
      status: 'not-connected',
      connectUrl: expect.stringContaining(`/connect/supabase?project=${other.id}`),
    });
    const change = await call('change_database', {
      projectId: other.id,
      name: 'add_notes',
      summary: 'Notes for visitors',
      sql: NOTES_TABLE,
    });
    expect(change).toMatchObject({
      isError: true,
      body: { error: { code: 'NOT_AVAILABLE', reason: 'not-connected' } },
    });
  });

  it('makes the Supabase project itself once the account is approved (EB6.12)', async () => {
    const other = await world.addProject('Bella Hair');
    const create = (args: Record<string, unknown> = {}) =>
      call('create_backend', { projectId: other.id, near: 'emea', ...args });
    // Approved with the first project, so nobody is sent anywhere.
    expect((await call('get_backend', { projectId: other.id, connect: true })).body).toMatchObject({
      status: 'not-connected',
      approved: true,
      message: expect.stringContaining('create_backend'),
    });
    world.get(SupabaseBackendService).aiWaitMs = 0;
    expect((await create()).body).toMatchObject({ status: 'starting', name: 'Bella Hair' });
    const made = [...world.fake.projects.values()].find((row) => row.name === 'Bella Hair')!;
    expect(
      world.fake.calls.find((row) => row.path === '/v1/projects' && row.method === 'POST')!.body,
    ).toMatchObject({
      region_selection: { type: 'smartGroup', code: 'emea' },
    });
    // Asked again, it's the same one; and it's there once Supabase is done.
    expect((await create()).body.status).toBe('starting');
    Object.assign(made, { status: 'ACTIVE_HEALTHY', healthy: true });
    expect((await create()).body).toMatchObject({ status: 'ready' });
    expect(world.fake.count('POST', '/v1/projects')).toBe(1);
    // Supabase's free plan holds two.
    const third = await world.addProject('Third');
    const full = await create({ projectId: third.id });
    expect(full).toMatchObject({ isError: true });
    expect(JSON.stringify(full.body)).toContain('allows 2 active projects');
  });

  it('makes nothing the owner would pay for before they agreed, or without an approval (EB6.12)', async () => {
    world.get(SupabaseBackendService).aiWaitMs = 0;
    world.fake.organizations[0]!.plan = 'pro';
    const other = await world.addProject('Bella Hair');
    const create = (args: Record<string, unknown> = {}) =>
      call('create_backend', { projectId: other.id, near: 'americas', ...args });
    expect((await create()).body).toMatchObject({
      status: 'needs-agreement',
      message: expect.stringContaining('ownerAgreedToCost'),
    });
    expect(world.fake.count('POST', '/v1/projects')).toBe(0);
    expect((await create({ ownerAgreedToCost: true })).body.status).toBe('starting');

    await world.db.query(`UPDATE supabase_connections SET status = 'revoked'`);
    const third = await world.addProject('Third');
    expect((await create({ projectId: third.id })).body).toMatchObject({
      status: 'needs-approval',
      connectUrl: expect.stringContaining(`/connect/supabase?project=${third.id}`),
    });
  });

  it('opens the owner’s page from the AI app when it can, and only when they want to connect (EB5.3)', async () => {
    const other = await world.addProject('Plain');
    const url = expect.stringContaining(`/connect/supabase?project=${other.id}`);
    await world.db.query(`UPDATE supabase_connections SET status = 'revoked'`);
    const pages: { url: string; message: string }[] = [];
    let says: 'accept' | 'decline' = 'accept';
    const able = await connectAi(BASE_SCOPES, (page) => {
      pages.push(page);
      return says;
    });
    const ask = async (args: Record<string, unknown>) =>
      (await call('get_backend', { projectId: other.id, ...args }, able)).body;

    // Only looking opens nothing.
    expect(await ask({})).toMatchObject({ status: 'not-connected', connectUrl: url });
    expect(pages).toEqual([]);
    expect(await ask({ connect: true })).toMatchObject({
      status: 'not-connected',
      connectUrl: url,
      message: expect.stringContaining('open in the owner’s browser'),
    });
    expect(pages).toEqual([{ url, message: expect.stringContaining('“Plain”') }]);
    says = 'decline';
    expect(await ask({ connect: true })).toMatchObject({
      message: expect.stringContaining('didn’t want to'),
    });
    // Connected already: nothing to open.
    await world.db.query(`UPDATE supabase_connections SET status = 'ok'`);
    expect((await call('get_backend', { connect: true }, able)).body).toMatchObject({
      status: 'ready',
    });
    expect(pages).toHaveLength(2);
    await able.close();

    // An app that can't gets the link.
    await world.db.query(`UPDATE supabase_connections SET status = 'revoked'`);
    const plain = await call('get_backend', { projectId: other.id, connect: true });
    expect(plain.body).toMatchObject({ status: 'not-connected', connectUrl: url });
  });

  it('names the card it shows, and serves it (EB5.2)', async () => {
    const { tools } = await ai.listTools();
    const withCard = tools.filter((tool) => (tool['_meta'] as { ui?: unknown }).ui);
    expect(withCard.map((tool) => [tool.name, (tool['_meta'] as { ui: unknown }).ui])).toEqual([
      ['get_backend', { resourceUri: BACKEND_CARD_URI }],
    ]);
    const { contents } = await ai.readResource({ uri: BACKEND_CARD_URI });
    expect(contents).toMatchObject([
      { mimeType: 'text/html;profile=mcp-app', _meta: { ui: { prefersBorder: true, csp: {} } } },
    ]);
    const html = (contents[0] as { text: string }).text;
    expect(html).toContain('Connect Supabase');
    expect(html).not.toContain(world.project.id);
  });

  it('makes a table and reads it back: what’s there and who can see what', async () => {
    const made = await addNotes();
    expect(made.body).toMatchObject({
      status: 'applied',
      whoCanSeeWhat: [{ table: 'notes', read: 'Only the person it belongs to' }],
    });
    const { body } = await call('get_backend');
    expect(body).toMatchObject({
      status: 'ready',
      tables: [
        {
          name: 'notes',
          columns: expect.arrayContaining(['id bigint key', 'body text']),
          whoCan: { read: 'Only the person it belongs to', add: 'Only the person it belongs to' },
        },
      ],
      problems: [],
      signIn: { accounts: 0, newAccounts: 'open', methods: null },
      waiting: [],
      recentChanges: [{ name: 'add_notes', status: 'applied' }],
    });
    expect(JSON.stringify(body)).not.toContain('sb_');
  });

  it('refuses with what to write instead, and asks the owner for what can’t be undone', async () => {
    const open = await call('change_database', {
      name: 'add_open',
      summary: 'A table without rules',
      sql: 'create table public.open (id int)',
    });
    expect(open).toMatchObject({ isError: true, body: { error: { code: 'BAD_INPUT' } } });
    expect(JSON.stringify(open.body)).toContain('row level security');

    await addNotes();
    await world.database.client.query(
      `insert into notes (user_id, body) values (gen_random_uuid(), 'Mine')`,
    );
    const drop = {
      name: 'drop_notes',
      summary: 'Removes the notes',
      sql: 'drop table public.notes',
    };
    const asked = await call('change_database', drop);
    expect(asked.body).toMatchObject({
      status: 'waiting',
      approveUrl: expect.stringMatching(/\/projects\/[\w-]+\/integrations\/supabase$/),
    });
    const log = await world.db
      .getRepository(ProjectLogEntryEntity)
      .find({ where: { projectId: world.project.id, kind: 'ACTIVITY' } });
    expect(JSON.stringify(log.map((row) => row.data))).toContain('Asked for your yes');

    await world.answer(await world.waiting(), false).expect(200);
    expect((await call('get_backend')).hint).toMatchObject({ owner: { unread: 1 } });
    const heard = await call('read_messages');
    expect(JSON.stringify(heard.body)).toContain('No: Removes the notes');
    expect((await call('change_database', drop)).body).toMatchObject({ status: 'declined' });
  });

  it('says in the account export where the app’s data is, and never a token (EB6.5)', async () => {
    const { body } = await world.api().get('/me/export').expect(200);
    expect(body.projects[0].supabase).toEqual({
      project: 'Notes',
      url: `https://supabase.com/dashboard/project/${world.remote.ref}`,
    });
    expect(body.supabaseAccounts).toEqual([
      { organization: expect.any(String), connectedAt: expect.any(String) },
    ]);
    expect(JSON.stringify(body)).not.toMatch(/sbp_|refresh_\d/);
  });

  it('shows the owner the same on the Supabase page, with a checklist only they tick off', async () => {
    await addNotes();
    await call('add_owner_steps', {
      steps: [{ key: 'open-twilio', title: 'Open a Twilio account', steps: ['Go to Twilio'] }],
    });
    const page = async () => (await world.api().get(`${world.base()}/overview`).expect(200)).body;
    const seen = await page();
    expect(seen.now).toMatchObject({
      access: [{ table: 'notes', read: 'own' }],
      problems: [],
      functions: [],
      signIn: { newAccounts: 'open', methods: null },
      accounts: 0,
    });
    const [step] = seen.steps;
    expect(step).toMatchObject({ title: 'Open a Twilio account', doneAt: null });
    await world.api().post(`${world.base()}/steps/${step.id}`).send({ done: true }).expect(204);
    expect((await page()).steps[0].doneAt).not.toBeNull();
    const other = await world.addProject('Other');
    await world
      .api()
      .delete(`${world.base(other)}/steps/${step.id}`)
      .expect(404);
    await world.api().delete(`${world.base()}/steps/${step.id}`).expect(204);
    expect((await page()).steps).toEqual([]);

    // Supabase down: the page still shows the rest.
    world.fake.down = true;
    expect(await page()).toEqual({ now: null, steps: [] });
  });

  it('reads rows only with the visitors’ data permission, never accounts, never too many', async () => {
    await addNotes();
    await world.database.client.query(
      `insert into notes (user_id, body) select gen_random_uuid(), 'note ' || n from generate_series(1, 150) n`,
    );
    const some = await call('query_database', { sql: 'select body from notes order by id' });
    expect(some.body).toMatchObject({ count: 100, note: expect.any(String) });
    expect((some.body.rows as object[])[0]).toEqual({ body: 'note 1' });
    const wrong = await call('query_database', { sql: 'select nope from notes' });
    expect(JSON.stringify(wrong.body)).toContain('does not exist');
    const accounts = await call('query_database', { sql: 'select email from auth.users' });
    expect(accounts).toMatchObject({ isError: true, body: { error: { code: 'BAD_INPUT' } } });

    const limited = await connectAi(BASE_SCOPES);
    const refused = await call('query_database', { sql: 'select 1' }, limited).catch(
      (error: Error) => error.message,
    );
    expect(JSON.stringify(refused)).toMatch(/contacts:read|scope/i);
    await limited.close();
  });

  it('reads the logs without who the visitors are', async () => {
    await world.write({
      'supabase/functions/hello/index.ts': `export default { fetch: () => new Response('hi') };`,
    });
    const deployed = await call('deploy_function', {
      name: 'hello',
      summary: 'Says hello to visitors',
      access: 'signed-in',
    });
    expect(deployed.body).toMatchObject({
      status: 'applied',
      url: expect.stringContaining('/hello'),
    });
    world.remote.logs = [
      {
        timestamp: '2026-12-21 10:00:00.123',
        source: 'function_logs',
        function_id: 'id-hello',
        event_message: 'could not text +49 170 1234567 (ana@example.com)',
      },
      {
        timestamp: '2026-12-21 09:59:00',
        source: 'edge_logs',
        status: '403',
        method: 'GET',
        path: '/rest/v1/notes',
      },
    ];
    const { body } = await call('get_backend_logs', { function: 'hello', hours: 24 });
    expect(body.lines).toEqual([
      {
        at: '2026-12-21T10:00:00.123Z',
        from: 'function',
        name: 'hello',
        status: null,
        message: 'could not text [phone] ([email])',
      },
      {
        at: '2026-12-21T09:59:00.000Z',
        from: 'request',
        name: null,
        status: 403,
        message: 'GET /rest/v1/notes',
      },
    ]);
    const asked = world.fake.calls.findLast((row) => row.path.endsWith('/logs'))!.body;
    expect(asked).toContain(`log_attributes['function_id'] = 'id-hello'`);
    const unknown = await call('get_backend_logs', { function: `x' or 1=1 --` });
    expect(unknown).toMatchObject({ isError: true, body: { error: { code: 'BAD_INPUT' } } });

    // Taken down again; without remove, it says who calls it.
    const noAccess = await call('deploy_function', { name: 'hello', summary: 'Says hello' });
    expect(noAccess).toMatchObject({ isError: true, body: { error: { code: 'BAD_INPUT' } } });
    const removed = await call('deploy_function', {
      name: 'hello',
      summary: 'Not needed any more',
      remove: true,
    });
    expect(removed.body).toMatchObject({ status: 'applied', removed: true });
    expect(world.remote.functions).toEqual([]);
  });

  it('sets up sign-in: confirmed emails, this project’s own addresses, Google as a step', async () => {
    Object.assign(world.remote.auth, {
      mailer_autoconfirm: true,
      uri_allow_list: 'myapp://callback',
      password_min_length: 6,
    });
    const set = await call('set_up_sign_in', { methods: ['email-link', 'password', 'google'] });
    expect(set.body).toMatchObject({ status: 'applied', google: expect.any(String) });
    expect(world.remote.auth).toMatchObject({
      external_email_enabled: true,
      mailer_autoconfirm: false,
      password_min_length: 8,
      disable_signup: false,
    });
    const allowed = String(world.remote.auth.uri_allow_list).split(',');
    expect(allowed).toContain('myapp://callback');
    // The preview's pattern fits this project's addresses only.
    expect(allowed.filter((entry) => entry.includes('*') && !entry.endsWith('/**'))).toHaveLength(
      1,
    );
    expect(allowed.some((entry) => entry.startsWith('*') || entry.includes('//*'))).toBe(false);

    const before = await call('get_backend');
    expect(before.body).toMatchObject({
      signIn: { google: false, methods: ['email-link', 'google', 'password'] },
      ownerSteps: [{ key: 'google-sign-in', done: false }],
    });
    world.remote.auth.external_google_enabled = true;
    await call('get_backend');
    expect((await call('get_backend')).body).toMatchObject({
      signIn: { google: true },
      ownerSteps: [{ key: 'google-sign-in', done: true }],
    });

    // Published: Supabase's list follows, and sends people to the live site. The owner's own entry stays.
    const signIn = world.get(SupabaseSignInService);
    const projects = world.db.getRepository(ProjectEntity);
    await projects.update(world.project.id, { status: 'PUBLISHED', customDomain: 'notes.example' });
    await signIn.followAddresses(world.project.id);
    expect(world.remote.auth.site_url).toMatch(/^https?:\/\/notes\.example$/);
    expect(world.remote.auth.uri_allow_list).toContain('//notes.example/**');
    await projects.update(world.project.id, { customDomain: 'other.example' });
    await signIn.followAddresses(world.project.id);
    expect(world.remote.auth.site_url).toMatch(/^https?:\/\/other\.example$/);
    expect(world.remote.auth.uri_allow_list).not.toContain('notes.example');
    expect(world.remote.auth.uri_allow_list).toContain('myapp://callback');
  });

  it('asks before opening sign-up that the owner had closed', async () => {
    world.remote.auth.disable_signup = true;
    const set = await call('set_up_sign_in', { methods: ['email-code'] });
    expect(set.body).toMatchObject({ status: 'waiting' });
    expect(world.remote.auth.disable_signup).toBe(true);
    await world.answer(await world.waiting(), true).expect(200);
    expect(world.remote.auth.disable_signup).toBe(false);
  });

  it('keeps the owner’s checklist: rewritten by key, ticked off by the saved key, no keys in it', async () => {
    const step = {
      key: 'twilio-key',
      title: 'Add your Twilio key',
      steps: ['Open the Twilio console.', 'Copy the auth token.'],
      secretName: 'TWILIO_TOKEN',
    };
    await call('add_owner_steps', { steps: [step] });
    await call('add_owner_steps', { steps: [{ ...step, title: 'Add the Twilio token' }] });
    expect((await call('get_backend')).body.ownerSteps).toEqual([
      { key: 'twilio-key', title: 'Add the Twilio token', done: false },
    ]);
    await world
      .api()
      .put(`/projects/${world.project.id}/app/secrets/TWILIO_TOKEN`)
      .send({ value: 'a-made-up-value' })
      .expect(200);
    expect((await call('get_backend')).body).toMatchObject({
      savedKeys: ['TWILIO_TOKEN'],
      ownerSteps: [{ key: 'twilio-key', done: true }],
    });
    const key = ['sb', 'secret', 'a1B2'.repeat(6)].join('_');
    const bad = await call('add_owner_steps', {
      steps: [{ ...step, key: 'other', values: [{ label: 'Key', value: key }] }],
    });
    expect(bad).toMatchObject({ isError: true, body: { error: { code: 'BAD_INPUT' } } });
  });

  it('says reconnect, with the page, once the approval is gone', async () => {
    world.fake.revokeAll();
    world.fake.expireAccess();
    const refused = await call('query_database', { sql: 'select 1' });
    expect(refused.body).toMatchObject({
      error: {
        code: 'NOT_AVAILABLE',
        reason: 'revoked',
        url: expect.stringMatching(/\/integrations\/supabase$/),
      },
    });
  });

  it('keeps Users and File storage off, and the owner’s lists on', async () => {
    const users = await call('enable_capability', { capabilities: ['users'] });
    expect(users.isError).toBe(true);
    expect(JSON.stringify(users.body)).toContain('Supabase');
    expect((await call('enable_capability', { capabilities: ['database'] })).isError).toBe(false);
  });

  describe('with our own database, sign-in and files switched off (EB8)', () => {
    const switchOff = () =>
      world.db
        .getRepository(UserEntity)
        .update({ id: world.project.userId }, { featuresOff: ['builtInBackend'] });
    const SCHEMA = JSON.stringify({
      version: 1,
      collections: {
        menu: {
          kind: 'content',
          label: 'Menu',
          fields: { name: { type: 'text', required: true } },
        },
      },
    });
    const saveSchema = (projectId: string, client: Client) =>
      call(
        'write_file',
        {
          projectId,
          path: 'app/schema.json',
          content: SCHEMA,
          expectedSha: null,
          summary: 'A menu',
        },
        client,
      );
    const capabilitiesOf = async (id: string) =>
      (await world.db.getRepository(ProjectEntity).findOneByOrFail({ id })).capabilities;

    it('a new project can’t turn them on or save code that uses them, and is sent to Supabase', async () => {
      const fresh = await world.addProject('Fresh');
      await switchOff();
      const client = await connectAi();
      expect(client.getInstructions()).toContain('New projects have no other database');
      expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain(
        'use_project_data',
      );
      for (const capability of ['database', 'users', 'files']) {
        expect(
          // oxlint-disable-next-line no-await-in-loop -- one at a time: each is its own refusal
          await call(
            'enable_capability',
            { projectId: fresh.id, capabilities: [capability] },
            client,
          ),
        ).toMatchObject({
          isError: true,
          body: {
            error: {
              code: 'NOT_AVAILABLE',
              reason: 'BUILT_IN_BACKEND_OFF',
              hint: expect.stringContaining('create_backend'),
            },
          },
        });
      }
      expect(await saveSchema(fresh.id, client)).toMatchObject({
        isError: true,
        body: { error: { code: 'EDIT_FAILED', message: expect.stringContaining('Supabase') } },
      });
      expect(await capabilitiesOf(fresh.id)).toEqual([]);
      // The rest is still there.
      const leads = await call(
        'enable_capability',
        { projectId: fresh.id, capabilities: ['leads', 'secrets'] },
        client,
      );
      expect(leads.isError).toBeFalsy();
      expect(
        (await call('get_backend', { projectId: fresh.id }, client)).body.message,
      ).not.toContain('built-in');
      await client.close();
    });

    it('a project that already uses them keeps all of them', async () => {
      const older = await world.addProject('Older');
      expect((await saveSchema(older.id, ai)).isError).toBeFalsy();
      expect(await capabilitiesOf(older.id)).toEqual(['database']);
      await switchOff();
      const client = await connectAi();
      const users = await call(
        'enable_capability',
        { projectId: older.id, capabilities: ['users'] },
        client,
      );
      expect(users.isError).toBeFalsy();
      expect(await capabilitiesOf(older.id)).toEqual(['database', 'users']);
      await client.close();
    });
  });
});
