// Post-deploy smoke check (F14.1.6): confirms the deployed dashboard actually serves, auth works end to end,
// and the events stream connects — the three things a broken deploy most often breaks. Not a browser test: it
// drives the same API a browser would, which is faster and more reliable in a deploy pipeline than spinning up
// a headless browser just to click through a login form.
//
// Usage: SMOKE_BASE_URL=https://app.example.com SMOKE_EMAIL=... SMOKE_PASSWORD=... node scripts/smoke-test.mjs
const baseUrl = process.env.SMOKE_BASE_URL;
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;

if (!baseUrl || !email || !password) {
  console.error('smoke-test: set SMOKE_BASE_URL, SMOKE_EMAIL and SMOKE_PASSWORD');
  process.exit(1);
}

async function step(label, fn) {
  process.stdout.write(`${label}... `);
  try {
    await fn();
    console.log('ok');
  } catch (error) {
    console.log('FAILED');
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

let accessToken;

await step('login page loads', async () => {
  const response = await fetch(new URL('/login', baseUrl));
  if (!response.ok) {
    throw new Error(`GET /login → ${response.status}`);
  }
});

await step('logging in as the smoke user', async () => {
  const response = await fetch(new URL('/api/v1/auth/login', baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) {
    throw new Error(`POST /api/v1/auth/login → ${response.status}`);
  }
  const body = await response.json();
  accessToken = body.accessToken;
  if (!accessToken) {
    throw new Error('login response had no accessToken');
  }
});

await step('events stream connects', async () => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(new URL('/api/v1/events', baseUrl), {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`GET /api/v1/events → ${response.status}`);
    }
    if (!response.headers.get('content-type')?.includes('text/event-stream')) {
      throw new Error(`unexpected content-type: ${response.headers.get('content-type')}`);
    }
    // One chunk is enough to know the stream is actually flowing, not just headers.
    const { value } = await response.body.getReader().read();
    if (!value || value.length === 0) {
      throw new Error('stream opened but sent no bytes before timeout');
    }
  } finally {
    clearTimeout(timeout);
  }
});

console.log('smoke-test: all checks passed');
