// MCP-FIRST-PLAN MF-U4 on dev: the manual script's steps, driven the way a connected app would (JSON-RPC to /mcp),
// against a running `./run.sh dev`. Makes a throwaway account and deletes it at the end. Dev only: `node scripts/mcp-dev-smoke.mjs`.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

const API = 'http://localhost:3010';
const REPO = '/Users/talha/Documents/projects/orngpages';
const results = [];
const step = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

function sql(statement) {
  return execFileSync(
    'docker',
    [
      'compose',
      '-f',
      'docker-compose.yml',
      '--env-file',
      '.env.dev',
      'exec',
      '-T',
      'postgres',
      'psql',
      '-U',
      'orngpages',
      '-d',
      'orngpages',
      '-v',
      'ON_ERROR_STOP=1',
      '-tA',
      '-c',
      statement,
    ],
    { cwd: REPO, encoding: 'utf8' },
  ).trim();
}
const q = (v) => `'${String(v).replaceAll("'", "''")}'`;

async function http(method, path, token, body) {
  const response = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: response.status, json, text };
}

function connectApp(email, name) {
  const token = `opm_at_${randomBytes(32).toString('base64url')}`;
  const hash = createHash('sha256').update(token, 'utf8').digest('hex');
  sql(`WITH u AS (SELECT id FROM users WHERE email = ${q(email)}),
    c AS (INSERT INTO mcp_clients (id, "clientId", kind, name, "redirectUris")
          VALUES (gen_random_uuid(), gen_random_uuid()::text, 'dcr', ${q(name)}, '[]'::jsonb) RETURNING id),
    g AS (INSERT INTO mcp_grants (id, "userId", "clientId", scopes, "allProjects")
          SELECT gen_random_uuid(), u.id, c.id, ARRAY['projects:read','projects:write','projects:publish'], true FROM u, c
          RETURNING id)
    INSERT INTO mcp_tokens (id, "grantId", kind, "tokenHash", "familyId", "expiresAt")
    SELECT gen_random_uuid(), g.id, 'access', decode('${hash}', 'hex'), gen_random_uuid(), now() + interval '1 hour' FROM g`);
  return token;
}

let id = 0;
async function tool(token, name, args = {}) {
  const response = await fetch(`${API}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++id,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const text = await response.text();
  const body = text.startsWith('{') ? text : (/^data: (.+)$/m.exec(text)?.[1] ?? '{}');
  const parsed = JSON.parse(body);
  const result = parsed.result ?? {};
  const texts = (result.content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => {
      try {
        return JSON.parse(c.text);
      } catch {
        return {};
      }
    });
  const hint = texts.slice(1).find((t) => t.owner || t.compactionDue || t.reminder) ?? {};
  return {
    isError: result.isError === true || Boolean(parsed.error),
    body: result.structuredContent ?? texts[0] ?? parsed.error ?? {},
    hint,
  };
}

const email = `mcp-smoke-${Date.now()}@gmail.com`;
const password = 'pool-season-2026';
try {
  const signup = await http('POST', '/auth/signup', undefined, { email, password });
  step('a new account signs up', signup.status < 300, String(signup.status));
  sql(
    `UPDATE users SET "emailVerifiedAt" = now(), features = array_append(features, 'mcp') WHERE email = ${q(email)}`,
  );
  const login = await http('POST', '/auth/login', undefined, { email, password });
  const owner = login.json?.accessToken;
  step('the owner signs in', Boolean(owner));

  // 1. Connect (as consent would) and paste the ready prompt: list_projects, then get_handoff.
  const created = await http('POST', '/projects', owner, { name: 'Pool Pros' });
  const projectId = created.json?.id;
  step('a project is made in the dashboard', Boolean(projectId), created.json?.name);
  await http('POST', `/projects/${projectId}/intake/complete`, owner);
  const claude = connectApp(email, 'Claude');
  const listed = await tool(claude, 'list_projects');
  step(
    'the app sees the project',
    (listed.body.projects ?? []).some((p) => p.id === projectId),
  );
  const first = await tool(claude, 'get_handoff', { projectId });
  step(
    'get_handoff answers with the site state',
    !first.isError && Array.isArray(first.body.project?.pages),
    first.body.next,
  );

  // 2. Watch the build in the log: a section and a reply.
  const files = await tool(claude, 'list_files', { projectId });
  const home = (files.body.files ?? []).find((f) => f.kind === 'page');
  const section = `export default function Hero() {\n  return (\n    <section data-section-id="hero" className="px-6 py-24 text-center">\n      <h1 className="text-4xl font-bold">Pool Pros</h1>\n      <p className="mt-4 text-muted-foreground">Weekly pool cleaning in Austin.</p>\n    </section>\n  );\n}\n`;
  const read = await tool(claude, 'read_files', { projectId, paths: [home.path] });
  const homeContent = read.body.files?.[0]?.content ?? '';
  const withHero = homeContent.includes('Hero')
    ? homeContent
    : `import Hero from '../sections/Hero';\n${homeContent.replace(/return \(\s*\n?(\s*)<([a-zA-Z]+)([^>]*)>/, (m, sp, tag, attrs) => `return (\n${sp}<${tag}${attrs}>\n${sp}  <Hero />`)}`;
  const built = await tool(claude, 'apply_changes', {
    projectId,
    summary: 'Added the hero',
    changes: [
      { kind: 'write', path: 'src/sections/Hero.tsx', content: section, expectedSha: null },
      { kind: 'write', path: home.path, content: withHero, expectedSha: home.sha },
    ],
  });
  step(
    'the app builds a section through the build gate',
    !built.isError,
    built.isError ? JSON.stringify(built.body).slice(0, 200) : built.body.versionId,
  );
  const replied = await tool(claude, 'post_message', {
    projectId,
    text: 'Built the home page hero.',
  });
  step('its reply posts to the log', !replied.isError);
  let log = await http('GET', `/projects/${projectId}/log`, owner);
  const activity = (log.json?.entries ?? []).find((e) => e.kind === 'ACTIVITY');
  step(
    'the log shows the activity with a change to undo',
    Boolean(activity?.data?.steps?.some((s) => s.versionId)),
    activity?.text,
  );
  // MF11.6: the card says what changed in the site's terms (the home page, its Hero part).
  const facts = activity?.data?.steps?.find((s) => s.changes)?.changes;
  step(
    'the card names the page and part it changed',
    Boolean(facts?.pages?.some((page) => page.path === '/')),
    JSON.stringify(facts),
  );
  // MF11.7: the reply asks the worker for the card's picture at once.
  let picture = null;
  for (let tries = 0; tries < 20 && !picture; tries += 1) {
    // oxlint-disable-next-line no-await-in-loop -- polling: each try waits for the one before
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    // oxlint-disable-next-line no-await-in-loop -- polling
    const fresh = await http('GET', `/projects/${projectId}/log`, owner);
    picture = (fresh.json?.entries ?? []).find((e) => e.data?.picture)?.data.picture ?? null;
  }
  step('the card gets a picture of the changed page', Boolean(picture?.url), picture?.path);

  // 3. The owner writes; the app hears it on its next call, reads it and answers.
  await http('POST', `/projects/${projectId}/log/messages`, owner, {
    text: 'Please add our phone number.',
  });
  const hinted = await tool(claude, 'get_project', { projectId });
  step(
    "the next result brings the owner's message",
    hinted.hint.owner?.messages?.[0]?.text === 'Please add our phone number.',
  );
  const asked = await tool(claude, 'ask_owner', {
    projectId,
    form: { title: 'Your phone', fields: [{ key: 'phone', label: 'Phone', type: 'phone' }] },
  });
  const answered = await http(
    'POST',
    `/projects/${projectId}/log/cards/${asked.body.cardId}/details`,
    owner,
    { answers: ['+1 512 834 2671'] },
  );
  step('the owner answers the card in the log', answered.status === 200);
  const answer = await tool(claude, 'get_project', { projectId });
  step('the answer reaches the app', JSON.stringify(answer.hint).includes('+1 512 834 2671'));
  log = await http('GET', `/projects/${projectId}/log`, owner);
  const ownerMessage = (log.json?.entries ?? []).find(
    (e) => e.author === 'OWNER' && e.kind === 'MESSAGE',
  );
  step('the log shows "Read by Claude"', ownerMessage?.readBy === 'Claude');

  // 4. Switch apps: a handoff note, then another app carries on.
  await tool(claude, 'write_handoff_note', {
    projectId,
    goal: 'A site for Pool Pros',
    done: 'The hero',
    nextSteps: 'Add the phone to the header',
  });
  const chatgpt = connectApp(email, 'ChatGPT');
  const handoff = await tool(chatgpt, 'get_handoff', { projectId });
  step(
    'a second app starts from the note',
    handoff.body.note?.text?.includes('Add the phone to the header'),
    handoff.body.note?.by,
  );

  // 5. Undo from the log: the whole card (MF11.8).
  const versionIds = activity.data.steps.filter((s) => s.versionId).map((s) => s.versionId);
  const undone = await http('POST', `/projects/${projectId}/code/versions/revert-many`, owner, {
    versionIds,
  });
  step(
    "the card's Undo reverts its changes",
    undone.status < 300 && undone.json?.stopped === null,
    String(undone.status),
  );

  // 6. Publish.
  const published = await tool(chatgpt, 'publish_project', { projectId, confirm: true });
  step(
    'the app publishes',
    !published.isError,
    published.isError ? JSON.stringify(published.body).slice(0, 200) : published.body.status,
  );

  // 7. Records, business details and a domain start, each seen in the dashboard.
  const details = await tool(chatgpt, 'update_business_details', {
    projectId,
    settings: { serviceArea: 'Austin and nearby' },
  });
  const shown = await tool(claude, 'get_project', { projectId });
  step(
    'business details are saved and shown to apps (the site renders them)',
    !details.isError && JSON.stringify(shown.body).includes('Austin and nearby'),
  );
  const enabled = await tool(chatgpt, 'enable_capability', {
    projectId,
    capabilities: ['database'],
  });
  step('a capability turns on', !enabled.isError);
  const storeRefused = await tool(chatgpt, 'enable_capability', {
    projectId,
    capabilities: ['store'],
  });
  step('the store is not offered', storeRefused.isError);
  const domain = await tool(chatgpt, 'connect_domain', {
    projectId,
    domain: 'poolpros-smoke-test.com',
  });
  step(
    'a domain connection starts (DNS records to add)',
    !domain.isError || JSON.stringify(domain.body).includes('PLAN'),
    JSON.stringify(domain.body).slice(0, 160),
  );

  // The switch, read by signed-out pages.
  const status = await http('GET', '/platform/status');
  step(
    'the public switch answers',
    typeof status.json?.builderChat === 'boolean',
    JSON.stringify(status.json),
  );
} catch (error) {
  step('the run finished', false, error instanceof Error ? error.message : String(error));
} finally {
  // Leave nothing behind: the account and everything under it (cascade).
  try {
    sql(`DELETE FROM users WHERE email = ${q(email)}`);
    console.log('cleanup: test account deleted');
  } catch (e) {
    console.log('cleanup failed', String(e));
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
}
