import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { JwtService } from '@nestjs/jwt';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppConfigService } from '../config/app-config.service';
import type { EditionInfo } from '../edition/ports';
import { TERMINAL_COOKIE, TerminalAccess } from './terminal-access';
import { terminalConfigured, terminalEnabled } from './terminal-enabled';
import {
  originAllowed,
  PAGE_SCRIPT,
  proxyHttp,
  terminalPageHeaders,
  ttyProjectId,
  withPageScript,
} from './terminal-proxy';
import type { TerminalSession } from './terminal-sessions';
import { TerminalService } from './terminal.service';

const P1 = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a51';
const P2 = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a52';
const OWNER = '0190a1b2-0000-7000-8000-000000000001';
const SID = '0190a1b2-0000-7000-8000-0000000000aa';
const APP_URL = 'https://app.example.com';

interface World {
  liveSessions: Set<string>;
  suspended: boolean;
  projects: Map<string, string>;
}

function config(overrides: Record<string, unknown> = {}): AppConfigService {
  const groups: Record<string, Record<string, unknown>> = {
    auth: { JWT_ACCESS_SECRET: 'a'.repeat(48), COOKIE_SECURE: true },
    core: {
      APP_URL,
      API_URL: APP_URL,
      SINGLE_OWNER: true,
      TERMINAL_ENABLED: true,
      TERMINAL_TTYD_PATH: 'ttyd',
      TERMINAL_IDLE_MINUTES: 30,
      ...overrides,
    },
  };
  return { get: (group: string) => groups[group] } as unknown as AppConfigService;
}

/** Repositories answering from `world`, as the TypeORM calls `TerminalAccess` makes. */
function access(world: World): TerminalAccess {
  type Where = Record<string, unknown>;
  const refreshTokens = {
    count: ({ where }: { where: Where }) =>
      Promise.resolve(
        where.userId === OWNER && world.liveSessions.has(where.familyId as string) ? 1 : 0,
      ),
  };
  const users = {
    findOne: ({ where }: { where: Where }) =>
      Promise.resolve(
        where.id === OWNER
          ? { id: OWNER, product: 'pages', suspendedAt: world.suspended ? new Date() : null }
          : null,
      ),
  };
  const projects = {
    findOne: ({ where }: { where: Where }) =>
      Promise.resolve(
        world.projects.get(where.id as string) === where.userId ? { id: where.id } : null,
      ),
  };
  return new TerminalAccess(
    new JwtService({}),
    config(),
    users as never,
    projects as never,
    refreshTokens as never,
  );
}

describe('TerminalAccess (OS5.2): only the owner, signed in, reaches the terminal', () => {
  let world: World;
  let terminalAccess: TerminalAccess;

  beforeEach(() => {
    world = {
      liveSessions: new Set([SID]),
      suspended: false,
      projects: new Map([
        [P1, OWNER],
        [P2, 'someone-else'],
      ]),
    };
    terminalAccess = access(world);
  });

  it('trades a ticket once for a cookie that grants that project only', async () => {
    const ticket = terminalAccess.issueTicket({ userId: OWNER, sid: SID }, P1);
    const granted = await terminalAccess.redeemTicket(ticket, P1);
    expect(granted).not.toBeNull();
    expect(await terminalAccess.redeemTicket(ticket, P1)).toBeNull();
    expect(await terminalAccess.verify(granted!.cookie, P1)).toEqual({ userId: OWNER });
    expect(await terminalAccess.verify(granted!.cookie, P2)).toBeNull();
  });

  it("refuses a ticket for another project, or for one that isn't the owner's", async () => {
    const ticket = terminalAccess.issueTicket({ userId: OWNER, sid: SID }, P1);
    expect(await terminalAccess.redeemTicket(ticket, P2)).toBeNull();
    const theirs = terminalAccess.issueTicket({ userId: OWNER, sid: SID }, P2);
    expect(await terminalAccess.redeemTicket(theirs, P2)).toBeNull();
  });

  it('stops granting once the owner signs out, is suspended, or loses the project', async () => {
    const { cookie } = (await terminalAccess.redeemTicket(
      terminalAccess.issueTicket({ userId: OWNER, sid: SID }, P1),
      P1,
    ))!;
    world.liveSessions.clear();
    expect(await terminalAccess.verify(cookie, P1)).toBeNull();
    world.liveSessions.add(SID);
    world.suspended = true;
    expect(await terminalAccess.verify(cookie, P1)).toBeNull();
    world.suspended = false;
    world.projects.set(P1, 'new-owner');
    expect(await terminalAccess.verify(cookie, P1)).toBeNull();
  });

  it('refuses forged, expired and wrong-kind tokens', async () => {
    const jwt = new JwtService({});
    const forged = jwt.sign(
      { sub: OWNER, sid: SID, pid: P1 },
      { secret: 'b'.repeat(48), audience: 'orngpages-terminal' },
    );
    expect(await terminalAccess.verify(forged, P1)).toBeNull();
    const terminalSecret = createHmac('sha256', 'a'.repeat(48))
      .update('orngpages-terminal')
      .digest('base64url');
    const expired = jwt.sign(
      { sub: OWNER, sid: SID, pid: P1, exp: Math.floor(Date.now() / 1000) - 10 },
      { secret: terminalSecret, audience: 'orngpages-terminal' },
    );
    expect(await terminalAccess.verify(expired, P1)).toBeNull();
    // A ticket isn't a cookie, nor is the dashboard's access token.
    const ticket = terminalAccess.issueTicket({ userId: OWNER, sid: SID }, P1);
    expect(await terminalAccess.verify(ticket, P1)).toBeNull();
    const accessToken = jwt.sign({ sub: OWNER, sid: SID }, { secret: 'a'.repeat(48) });
    expect(await terminalAccess.verify(accessToken, P1)).toBeNull();
    expect(await terminalAccess.verify(undefined, P1)).toBeNull();
    // Signed with the access-token secret, a terminal cookie would pass as an access token (whose check reads no
    // audience); its own derived key keeps it from verifying as one.
    const redeemed = await terminalAccess.redeemTicket(
      terminalAccess.issueTicket({ userId: OWNER, sid: SID }, P1),
      P1,
    );
    expect(redeemed).not.toBeNull();
    expect(() => jwt.verify(redeemed!.cookie, { secret: 'a'.repeat(48) })).toThrow(
      'invalid signature',
    );
  });

  it('scopes the cookie to the project terminal path, HttpOnly and SameSite=Strict', () => {
    expect(terminalAccess.cookieOptions(P1)).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: `/api/v1/projects/${P1}/terminal`,
    });
  });
});

describe('the edition gate (OS5)', () => {
  const selfHosted = { name: 'self-hosted', paymentsMode: () => 'off' } as EditionInfo;
  const cloud = { name: 'cloud', paymentsMode: () => 'live' } as EditionInfo;

  it('is on only self-hosted, single owner, with TERMINAL_ENABLED', () => {
    expect(terminalEnabled(config(), selfHosted)).toBe(true);
    expect(terminalEnabled(config(), cloud)).toBe(false);
    expect(terminalEnabled(config({ SINGLE_OWNER: false }), selfHosted)).toBe(false);
    expect(terminalEnabled(config({ TERMINAL_ENABLED: false }), selfHosted)).toBe(false);
    expect(terminalConfigured(config({ TERMINAL_ENABLED: false }))).toBe(false);
  });
});

describe('the proxy (OS5.2)', () => {
  let ttyd: Server;
  let seen: IncomingHttpHeaders[];
  let upgrades: IncomingHttpHeaders[];
  let api: Server;
  let world: World;
  let session: TerminalSession;
  let cookieValue: string;
  const CREDENTIAL = 'Basic dGVybWluYWw6c2VjcmV0';

  beforeEach(async () => {
    seen = [];
    upgrades = [];
    // A stand-in for ttyd: answers only with its credential.
    ttyd = createServer((req, res) => {
      seen.push(req.headers);
      if (req.headers.authorization !== CREDENTIAL) {
        res.writeHead(401).end();
        return;
      }
      res
        .writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'x=1' })
        .end('<html>ttyd</html>');
    });
    ttyd.on('upgrade', (req, socket) => {
      upgrades.push(req.headers);
      socket.end(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
      );
    });
    await new Promise<void>((resolve) => ttyd.listen(0, '127.0.0.1', resolve));
    world = { liveSessions: new Set([SID]), suspended: false, projects: new Map([[P1, OWNER]]) };
    session = {
      projectId: P1,
      userId: OWNER,
      port: (ttyd.address() as AddressInfo).port,
      authorization: CREDENTIAL,
      folder: '/tmp/x',
      startedAt: 0,
      lastActivity: 0,
      sync: {} as never,
    };
    const terminalAccess = access(world);
    const service = new TerminalService(
      config(),
      { name: 'self-hosted', paymentsMode: () => 'off' },
      {} as never,
      terminalAccess,
      { httpAdapter: undefined } as never,
      {} as never,
      {} as never,
      () => {
        throw new Error('not used');
      },
    );
    Object.defineProperty(service, 'sessions', {
      value: {
        get: (id: string) => (id === P1 ? session : null),
        touch: () => undefined,
        ensureShell: () => Promise.resolve(),
      },
    });
    cookieValue = (await terminalAccess.redeemTicket(
      terminalAccess.issueTicket({ userId: OWNER, sid: SID }, P1),
      P1,
    ))!.cookie;
    api = createServer((req, res) => {
      proxyHttp(req, res, session, terminalPageHeaders([APP_URL]), () => undefined);
    });
    api.on('upgrade', (req, socket, head) => void service.upgrade(req, socket, head));
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  });

  afterEach(async () => {
    await new Promise((resolve) => ttyd.close(resolve));
    await new Promise((resolve) => api.close(resolve));
    api.closeAllConnections();
    ttyd.closeAllConnections();
  });

  const cookie = () => cookieValue;

  function upgrade(path: string, headers: Record<string, string>): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = request({
        host: '127.0.0.1',
        port: (api.address() as AddressInfo).port,
        path,
        headers: { connection: 'Upgrade', upgrade: 'websocket', ...headers },
      });
      req.on('upgrade', (res, socket) => {
        socket.destroy();
        resolve(res.statusCode ?? 0);
      });
      req.on('response', (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
  }

  const ws = `/api/v1/projects/${P1}/terminal/tty/ws`;

  it('upgrades only with the owner’s cookie, from the app’s origin, adding ttyd’s credential', async () => {
    expect(await upgrade(ws, { origin: APP_URL, cookie: `${TERMINAL_COOKIE}=${cookie()}` })).toBe(
      101,
    );
    expect(upgrades).toHaveLength(1);
    expect(upgrades[0]!.authorization).toBe(CREDENTIAL);
    expect(upgrades[0]!.cookie).toBeUndefined();
  });

  it('refuses an upgrade without the cookie, from another origin, or after sign-out', async () => {
    expect(await upgrade(ws, { origin: APP_URL })).toBe(401);
    expect(
      await upgrade(ws, {
        origin: 'https://evil.example',
        cookie: `${TERMINAL_COOKIE}=${cookie()}`,
      }),
    ).toBe(403);
    expect(await upgrade(ws, { cookie: `${TERMINAL_COOKIE}=${cookie()}` })).toBe(403);
    world.liveSessions.clear();
    expect(await upgrade(ws, { origin: APP_URL, cookie: `${TERMINAL_COOKIE}=${cookie()}` })).toBe(
      401,
    );
    expect(await upgrade('/api/v1/events', { origin: APP_URL })).toBe(404);
    expect(upgrades).toHaveLength(0);
  });

  it("forwards page requests with ttyd's credential and none of the browser's cookies, under the page's own headers", async () => {
    const response = await fetch(
      `http://127.0.0.1:${(api.address() as AddressInfo).port}/api/v1/projects/${P1}/terminal/tty/`,
      {
        headers: {
          cookie: `${TERMINAL_COOKIE}=${cookie()}; orngpages_rt=refresh`,
          authorization: 'Bearer dashboard',
        },
      },
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('ttyd');
    expect(seen[0]!.authorization).toBe(CREDENTIAL);
    expect(seen[0]!.cookie).toBeUndefined();
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('content-security-policy')).toContain(
      `frame-ancestors 'self' ${APP_URL}`,
    );
  });

  it('matches only terminal paths and the app’s origins', () => {
    expect(ttyProjectId(`/api/v1/projects/${P1}/terminal/tty/ws?x=1`)).toBe(P1);
    expect(ttyProjectId(`/api/v1/projects/${P1}/terminal/open`)).toBeNull();
    expect(ttyProjectId(`/api/v1/projects/../terminal/tty/`)).toBeNull();
    expect(originAllowed(APP_URL, [APP_URL])).toBe(true);
    expect(originAllowed('https://app.example.com.evil.io', [APP_URL])).toBe(false);
    expect(originAllowed('null', [APP_URL])).toBe(false);
  });
});

describe("ttyd's page (copy flash)", () => {
  it('adds the script before </body>, once', () => {
    const page = withPageScript('<html><body><div id="terminal"></div></body></html>');
    expect(page).toContain(`${PAGE_SCRIPT}</body>`);
    expect(page.split(PAGE_SCRIPT)).toHaveLength(2);
  });

  it('appends it to a page without </body>', () => {
    expect(withPageScript('<div></div>')).toBe(`<div></div>${PAGE_SCRIPT}`);
  });
});
