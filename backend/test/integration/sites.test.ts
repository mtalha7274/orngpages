import { request as httpRequest, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { chromium } from 'playwright';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TokenService } from '../../src/auth/token.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { addPageEdits } from '../../src/code/tools/site-edits';
import { AppConfigService } from '../../src/config/app-config.service';
import {
  DeploymentEntity,
  ENTITIES,
  NotificationEntity,
  ProjectBackendEntity,
  ProjectEntity,
} from '../../src/database/entities';
import { DeploymentsService } from '../../src/publishing/deployments.service';
import { SearchSettingsService } from '../../src/seo/search-settings.service';
import { AnalyticsFlushService } from '../../src/analytics/flush.service';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { waitFor } from '../agent-client';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { createSitesTestApp } from '../sites-app';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** B10.7.1-4 / B11.7.2-4: publish a code site and serve it through the real `sites` app. */
describe('published sites (sites host)', () => {
  let testApp: TestApp;
  let siteA: NestExpressApplication;
  let siteB: NestExpressApplication;
  let dataSource: DataSource;
  let code: CodeStoreService;
  let deployments: DeploymentsService;
  let rootDomain: string;
  let project: ProjectEntity;
  let host: string;
  let ownerToken: string;

  const get = (app: NestExpressApplication, path: string) =>
    request(app.getHttpServer()).get(path).set('Host', host);

  async function publish(): Promise<string> {
    const fresh = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    const deployment = await deployments.create(fresh, 'OWNER');
    await deployments.runPublishJob(deployment.id);
    return deployment.id;
  }

  async function setHeadline(text: string): Promise<void> {
    const files = await code.readFiles(project.id);
    const hero = [...files.keys()].find((path) => path.startsWith('src/sections/Hero'))!;
    const current = /<h1[^>]*>([^<]*)<\/h1>/.exec(files.get(hero)!)![1]!;
    const result = await code.applyEdits(
      project.id,
      project.userId,
      [{ kind: 'replace', path: hero, old: `>${current}</h1>`, new: `>${text}</h1>` }],
      { source: 'OWNER', summary: 'headline' },
    );
    expect(result.ok).toBe(true);
  }

  let previousApps: string | undefined;

  beforeAll(async () => {
    previousApps = process.env.INTERACTIVE_APPS_ENABLED;
    process.env.INTERACTIVE_APPS_ENABLED = 'true';
    testApp = await createTestApp();
    [siteA, siteB] = await Promise.all([
      createSitesTestApp(testApp.storage),
      createSitesTestApp(testApp.storage),
    ]);
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    code = testApp.app.get(CodeStoreService);
    deployments = testApp.app.get(DeploymentsService);
    rootDomain = testApp.app.get(AppConfigService).get('core').ROOT_DOMAIN;

    const user = await userFactory(dataSource)();
    project = await projectFactory(dataSource)({
      userId: user.id,
      seo: { description: 'Pool cleaning in Austin' },
      siteSettings: { businessName: 'Test Business', phone: '+15125550142', socials: {} },
    });
    for (const [order, type] of (['navbar', 'hero', 'contact-form', 'footer'] as const).entries()) {
      await sectionFactory(dataSource)({ projectId: project.id, type, order }); // eslint-disable-line no-await-in-loop
    }
    await code.ensureCode(project.id);
    const page = await addPageEdits(await code.readFiles(project.id), {
      path: '/services',
      title: 'Services',
      description: 'What we do',
    });
    const added = await code.applyEdits(project.id, user.id, page.edits, {
      source: 'OWNER',
      summary: 'page',
    });
    if (!added.ok) {
      throw new Error('adding the services page failed');
    }
    host = `${project.slug}.${rootDomain}`;
    ownerToken = testApp.app.get(TokenService).signAccessToken({ sub: user.id, sid: uuidv7() });
    await setHeadline('First headline');
    await publish();
  });

  afterAll(async () => {
    await Promise.all([siteA?.close(), siteB?.close()]);
    await dataSource?.destroy();
    await testApp?.close();
    await closeResetStateConnection();
    if (previousApps === undefined) delete process.env.INTERACTIVE_APPS_ENABLED;
    else process.env.INTERACTIVE_APPS_ENABLED = previousApps;
  });

  it('serves every page with a strict CSP, plus 404, robots and sitemap (B10.7.1)', async () => {
    const home = await get(siteA, '/').expect(200);
    expect(home.text).toContain('First headline');
    expect(home.headers['content-security-policy']).toMatch(/script-src[^;]*'sha256-/);
    // Scripts are hash-pinned; inline *styles* are allowed (section markup uses style attributes).
    const scriptSrc = /script-src([^;]*)/.exec(
      home.headers['content-security-policy'] as string,
    )![1]!;
    expect(scriptSrc).not.toContain('unsafe-inline');

    const services = await get(siteA, '/services').expect(200);
    expect(services.text).toContain('<h1>Services</h1>');

    await get(siteA, '/does-not-exist').expect(404);
    expect((await get(siteA, '/sitemap.xml').expect(200)).text).toContain('/services');
    expect((await get(siteA, '/robots.txt').expect(200)).text).toContain('Sitemap:');
  });

  it('sends the site CSP on a 304 too, never the default one (SITE-IMAGES-PLAN J1.3)', async () => {
    const home = await get(siteA, '/').expect(200);
    const csp = home.headers['content-security-policy'] as string;
    expect(csp).toContain('https://images.pexels.com');
    const etag = home.headers.etag as string;
    expect(etag).toBeTruthy();

    // A revisit: the browser revalidates, and merges the 304's headers into the cached page.
    const revisit = await get(siteA, '/').set('If-None-Match', etag).expect(304);
    expect(revisit.headers['content-security-policy']).toBe(csp);
    expect(revisit.headers.etag).toBe(etag);
    expect(revisit.headers['cache-control']).toBe(home.headers['cache-control']);

    // The host's own pages carry their own strict policy, not helmet's.
    const unknown = await request(siteA.getHttpServer())
      .get('/')
      .set('Host', `nobody.${rootDomain}`);
    expect(unknown.status).toBe(404);
    expect(unknown.headers['content-security-policy']).toMatch(/^default-src 'none'/);
  });

  it('passes a sign-in email’s link on to the site’s own Supabase (EXTERNAL-BACKEND-PLAN EB6.6)', async () => {
    const path = '/_auth/open?token=hash_of_token&type=signup&to=%2Faccount';
    // `siteOrigin` is on the dashboard's scheme.
    const { protocol } = new URL(testApp.app.get(AppConfigService).get('core').APP_URL);
    expect((await get(siteA, path).expect(303)).headers.location).toBe(`${protocol}//${host}/`);

    const backends = dataSource.getRepository(ProjectBackendEntity);
    const { id } = await backends.save(
      backends.create({ projectId: project.id, ref: 'abcdefghijklmnopqrst', name: 'Notes' }),
    );
    const { headers } = await get(siteA, path).expect(303);
    const to = new URL(headers.location!);
    expect(to.host).toBe('abcdefghijklmnopqrst.supabase.co');
    expect(to.searchParams.get('redirect_to')).toBe(`${protocol}//${host}/account`);
    expect(headers['cache-control']).toBe('no-store');
    await request(siteA.getHttpServer()).get(path).set('Host', `nobody.${rootDomain}`).expect(404);
    await backends.delete({ id });
  });

  it('serializes concurrent publishes: one live deployment at the end (B10.7.2)', async () => {
    await setHeadline('Concurrent one');
    const first = await deployments.create(
      await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id }),
      'OWNER',
    );
    await setHeadline('Concurrent two');
    const second = await deployments.create(
      await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id }),
      'OWNER',
    );
    const outcomes = await Promise.allSettled([
      deployments.runPublishJob(first.id),
      deployments.runPublishJob(second.id),
    ]);
    // The publish lock lets one through; the other is retried by BullMQ, like here.
    for (const [index, outcome] of outcomes.entries()) {
      if (outcome.status === 'rejected') {
        await deployments.runPublishJob([first.id, second.id][index]!); // eslint-disable-line no-await-in-loop
      }
    }
    const live = await dataSource
      .getRepository(DeploymentEntity)
      .find({ where: { projectId: project.id, status: 'LIVE' } });
    expect(live).toHaveLength(1);
    const saved = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    expect(saved.activeDeploymentId).toBe(live[0]!.id);
  });

  it('every sites instance serves the new version after a publish (B10.7.3)', async () => {
    await get(siteA, '/').expect(200);
    await get(siteB, '/').expect(200);
    await setHeadline('Fresh headline');
    await publish();
    await waitFor(async () => (await get(siteA, '/')).text.includes('Fresh headline'), 10_000);
    await waitFor(async () => (await get(siteB, '/')).text.includes('Fresh headline'), 10_000);
    expect((await get(siteB, '/')).text).toContain('Fresh headline');
  });

  it('runs in a real browser without CSP violations (B10.7.4)', async () => {
    const server = siteA.getHttpServer();
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const browser = await chromium.launch({
      args: [`--host-resolver-rules=MAP *.${rootDomain} 127.0.0.1`],
    });
    try {
      const page = await browser.newPage();
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') {
          problems.push(message.text());
        }
      });
      page.on('pageerror', (error) => problems.push(error.message));
      await page.addInitScript({
        content:
          "document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation: ' + e.violatedDirective + ' ' + e.blockedURI));",
      });
      await page.goto(`http://${host}:${port}/`, { waitUntil: 'load' });
      await page.waitForTimeout(500);
      expect(await page.locator('form[data-contact-form]').count()).toBeGreaterThan(0);
      // Fonts come from Google (not reachable offline); COOP needs HTTPS, which production has.
      const violations = problems.filter(
        (problem) => !/fonts\.(googleapis|gstatic)|Cross-Origin-Opener-Policy/.test(problem),
      );
      expect(violations).toEqual([]);
    } finally {
      await browser.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  describe('contact form (B11.7.2-4)', () => {
    const formKey = async () => {
      const html = (await get(siteA, '/').expect(200)).text;
      return /name="formKey" value="([^"]+)"/.exec(html)![1]!;
    };
    const submit = async (fields: Record<string, string>) =>
      request(siteA.getHttpServer())
        .post('/_forms/contact')
        .set('Host', host)
        .set('X-Forwarded-For', `10.0.0.${Math.floor(Math.random() * 250) + 1}`)
        .send({ formKey: await formKey(), _t: String(Date.now() - 10_000), ...fields });

    /** Each message reaches the owner as a `NEW_LEAD` notification (bell, email, push), holding the message. */
    const messagesFrom = (email: string) =>
      dataSource
        .getRepository(NotificationEntity)
        .createQueryBuilder('notification')
        .where('notification.projectId = :projectId', { projectId: project.id })
        .andWhere("notification.type = 'NEW_LEAD'")
        .andWhere("notification.payload->>'email' = :email", { email })
        .getMany();

    it('delivers every message to the owner, and fakes success for bots', async () => {
      const email = `visitor-${uuidv7()}@example.com`;
      expect((await submit({ name: 'Maria', email, message: 'Weekly cleaning?' })).status).toBe(
        200,
      );
      expect((await submit({ name: 'Maria', email, message: 'Also a quote?' })).status).toBe(200);
      const messages = await messagesFrom(email);
      expect(
        messages.map((row) => (row.payload as { message: string }).message).toSorted(),
      ).toEqual(['Also a quote?', 'Weekly cleaning?']);

      const botEmail = `bot-${uuidv7()}@example.com`;
      expect((await submit({ name: 'Bot', email: botEmail, company: 'Spam Inc' })).status).toBe(
        200,
      );
      expect(await messagesFrom(botEmail)).toHaveLength(0);

      expect((await submit({ name: 'Nobody' })).status).toBe(422);
    });

    it('reaches the owner in under 2s (p95), and a reconnect replays what was missed', async () => {
      const server = testApp.app.getHttpServer();
      await new Promise<void>((resolve) => server.listen(0, resolve));
      const { port } = server.address() as AddressInfo;
      const events: { id: string; type: string; at: number }[] = [];
      const open = (lastEventId?: string) =>
        new Promise<IncomingMessage>((resolve) => {
          const req = httpRequest({
            port,
            path: '/api/v1/events',
            headers: {
              Authorization: `Bearer ${ownerToken}`,
              ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
            },
          });
          req.on('response', (res) => {
            let buffer = '';
            res.on('data', (chunk: Buffer) => {
              buffer += chunk.toString('utf8');
              let end = buffer.indexOf('\n\n');
              while (end !== -1) {
                const block = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                const id = /^id: (.+)$/m.exec(block)?.[1];
                const type = /^event: (.+)$/m.exec(block)?.[1];
                if (id && type) {
                  events.push({ id, type, at: Date.now() });
                }
                end = buffer.indexOf('\n\n');
              }
            });
            resolve(res);
          });
          req.end();
        });

      try {
        const stream = await open();
        const latencies: number[] = [];
        for (let index = 0; index < 10; index += 1) {
          const before = events.filter((event) => event.type === 'notification.created').length;
          const sentAt = Date.now();
          // eslint-disable-next-line no-await-in-loop
          await submit({
            name: `Visitor ${index}`,
            email: `visitor-${uuidv7()}@example.com`,
            message: 'Hi',
          });
          // eslint-disable-next-line no-await-in-loop
          await waitFor(
            () => events.filter((event) => event.type === 'notification.created').length > before,
            5_000,
          );
          latencies.push(
            events.findLast((event) => event.type === 'notification.created')!.at - sentAt,
          );
        }
        const p95 = latencies.toSorted((a, b) => a - b)[Math.ceil(latencies.length * 0.95) - 1]!;
        expect(p95).toBeLessThan(2_000);

        const lastSeen = events.at(-1)!.id;
        stream.destroy();
        const missedEmail = `missed-${uuidv7()}@example.com`;
        await submit({ name: 'Missed', email: missedEmail, message: 'While you were away' });
        const countBefore = events.length;
        const replayed = await open(lastSeen);
        await waitFor(
          () => events.slice(countBefore).some((event) => event.type === 'notification.created'),
          5_000,
        );
        replayed.destroy();
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });

  // fix/store-intent: a store request is an order request form (OFFER-PLAN OF1.12). Its orders reach the owner the way
  // every lead does, which a database table never would.
  it('an order request form publishes with its own label and delivers each order as a lead', async () => {
    const page = await addPageEdits(await code.readFiles(project.id), {
      path: '/order-a-cake',
      title: 'Order a cake',
    });
    const pageEdit = page.edits.find((edit) => edit.kind === 'write' && edit.path === page.file);
    if (pageEdit?.kind !== 'write') throw new Error('addPageEdits wrote no page file');
    pageEdit.content = `import { LeadForm } from '@orngpages/site-kit';

export default function OrderACake() {
  return (
    <section className="section">
      <div className="container-narrow stack">
        <h1>Order a cake</h1>
        <LeadForm
          formKey="order"
          submitLabel="Send order request"
          message="required"
          messageLabel="Your order"
          messagePlaceholder="Which cake, size, pickup date and any note"
        />
      </div>
    </section>
  );
}
`;
    const added = await code.applyEdits(project.id, project.userId, page.edits, {
      source: 'OWNER',
      summary: 'order page',
    });
    expect(added.ok).toBe(true);
    await publish();

    const html = (await get(siteA, '/order-a-cake').expect(200)).text;
    expect(html).toContain('name="formKey" value="order"');
    expect(html).toContain('Your order');
    expect(html).toContain('placeholder="Which cake, size, pickup date and any note"');

    const email = `cake-${uuidv7()}@example.com`;
    const order = 'Chocolate cake, 8 inch, pickup Friday Oct 30, write "Happy birthday Sam"';
    const response = await request(siteA.getHttpServer())
      .post('/_forms/contact')
      .set('Host', host)
      .set('X-Forwarded-For', `10.0.1.${Math.floor(Math.random() * 250) + 1}`)
      .send({
        formKey: 'order',
        _t: String(Date.now() - 10_000),
        name: 'Sam',
        email,
        message: order,
      });
    expect(response.status).toBe(200);
    const leads = await dataSource
      .getRepository(NotificationEntity)
      .createQueryBuilder('notification')
      .where('notification.projectId = :projectId', { projectId: project.id })
      .andWhere("notification.type = 'NEW_LEAD'")
      .andWhere("notification.payload->>'email' = :email", { email })
      .getMany();
    expect(leads.map((row) => (row.payload as { message: string }).message)).toEqual([order]);
  });
  it('names the custom domain once it connects, and the subdomain once it goes (ANALYTICS-SEO-PLAN AS1.1.6)', async () => {
    const domain = `www.pools-${uuidv7().slice(-8)}.example.com`;
    // Sites are served on the dashboard's scheme (`siteOrigin`): http in this environment, https in production.
    const { protocol } = new URL(testApp.app.get(AppConfigService).get('core').APP_URL);
    const onDomain = (path: string) => request(siteA.getHttpServer()).get(path).set('Host', domain);
    await dataSource.getRepository(ProjectEntity).update(project.id, { customDomain: domain });
    expect(await deployments.rerenderLive(project.id)).toBe('done');
    await waitFor(
      async () =>
        (await onDomain('/')).text.includes(`rel="canonical" href="${protocol}//${domain}`),
      10_000,
    );
    expect((await onDomain('/sitemap.xml')).text).toContain(`${protocol}//${domain}/`);
    expect((await onDomain('/robots.txt')).text).toContain(
      `Sitemap: ${protocol}//${domain}/sitemap.xml`,
    );
    // Nothing to do the second time.
    expect(await deployments.staleAddressProjectIds()).not.toContain(project.id);

    await dataSource.getRepository(ProjectEntity).update(project.id, { customDomain: null });
    expect(await deployments.staleAddressProjectIds()).toContain(project.id);
    expect(await deployments.rerenderLive(project.id)).toBe('done');
    await waitFor(
      async () =>
        (await get(siteA, '/')).text.includes(`rel="canonical" href="${protocol}//${host}`),
      10_000,
    );
    expect((await get(siteA, '/sitemap.xml')).text).not.toContain(domain);
  });

  it("sends a renamed page's old address to the new one once published (AS1.7.7)", async () => {
    const files = await code.readFiles(project.id);
    const manifest = JSON.parse(files.get('site.json')!) as { pages: { path: string }[] };
    for (const page of manifest.pages) {
      if (page.path === '/services') {
        page.path = '/pool-cleaning';
      }
    }
    const renamed = await code.applyEdits(
      project.id,
      project.userId,
      [{ kind: 'write', path: 'site.json', content: JSON.stringify(manifest, null, 2) }],
      { source: 'OWNER', summary: 'rename' },
    );
    expect(renamed.ok && renamed.redirects).toEqual([
      { fromPath: '/services', toPath: '/pool-cleaning' },
    ]);
    // Until it's published, the live page still answers at its old address.
    await get(siteA, '/services').expect(200);

    await publish();
    await waitFor(async () => (await get(siteA, '/services?ref=x')).status === 301, 10_000);
    expect((await get(siteA, '/services?ref=x')).headers.location).toBe('/pool-cleaning?ref=x');
    await get(siteA, '/pool-cleaning').expect(200);
    await get(siteA, '/no-such-page').expect(404);
  });
  it('serves real icons, and applies search settings to the live site at once (AS1.2, AS1.9, AS1.11)', async () => {
    const icon = await get(siteA, '/favicon.ico').expect(200);
    expect(icon.headers['content-type']).toMatch(/image\/x-icon/);
    expect((await get(siteA, '/')).text).toContain('<link rel="icon" href="/favicon.ico?v=');

    const searchSettings = testApp.app.get(SearchSettingsService);
    const load = () => dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    await searchSettings.update(await load(), {
      hidden: true,
      verification: { google: '<meta name="google-site-verification" content="tok-123" />' },
    });
    expect(await deployments.rerenderLive(project.id)).toBe('done');
    await waitFor(
      async () => (await get(siteA, '/robots.txt')).text === 'User-agent: *\nDisallow: /\n',
      10_000,
    );
    const home = (await get(siteA, '/')).text;
    expect(home).toContain('<meta name="robots" content="noindex"/>');
    expect(home).toContain('<meta name="google-site-verification" content="tok-123"/>');

    await searchSettings.update(await load(), { hidden: false });
    expect(await deployments.rerenderLive(project.id)).toBe('done');
    await waitFor(async () => (await get(siteA, '/robots.txt')).text.includes('Allow: /'), 10_000);
    expect((await get(siteA, '/')).text).not.toContain('content="noindex"');
  });
  it('counts visits with their source and visitors once, and a lead with its source (ANALYTICS-SEO-PLAN AS2)', async () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const net = Math.floor(Math.random() * 200) + 20;
    const [ipA, ipB] = [`10.${net}.0.1`, `10.${net}.0.2`];
    const beacon = (ip: string, body: Record<string, unknown>) =>
      request(siteA.getHttpServer())
        .post('/_forms/visit')
        .set('Host', host)
        .set('User-Agent', ua)
        .set('X-Forwarded-For', ip)
        .send(body)
        .expect(204);
    await beacon(ipA, { path: '/', ref: 'www.google.com' });
    // A click inside the site keeps the visit's source (it isn't a new "Direct" visit).
    await beacon(ipA, { path: '/pool-cleaning' });
    await beacon(ipB, { path: '/', ref: 'l.instagram.com', us: 'instagram', uc: 'Spring Sale' });
    await beacon(ipB, { path: '/old-page', nf: 1 });
    // A bot is never counted.
    await request(siteA.getHttpServer())
      .post('/_forms/visit')
      .set('Host', host)
      .set('User-Agent', 'Mozilla/5.0 (compatible; Googlebot/2.1)')
      .send({ path: '/' })
      .expect(204);
    const html = (await get(siteA, '/').expect(200)).text;
    const lead = await request(siteA.getHttpServer())
      .post('/_forms/contact')
      .set('Host', host)
      .set('User-Agent', ua)
      .set('X-Forwarded-For', ipA)
      .send({
        formKey: /name="formKey" value="([^"]+)"/.exec(html)![1]!,
        _t: String(Date.now() - 10_000),
        name: 'Ana',
        email: `ana-${uuidv7()}@example.com`,
        message: 'A quote please',
      });
    expect(lead.status).toBe(200);

    await new AnalyticsFlushService(siteA.get(REDIS_CLIENT), dataSource).flush();
    const rows = (await dataSource.query(
      `SELECT "sourceGroup" AS g, dimension AS d, value AS v, pageviews, visits, visitors, actions
         FROM site_stats_daily WHERE "projectId" = $1 AND day = (now() AT TIME ZONE 'UTC')::date`,
      [project.id],
    )) as {
      g: string;
      d: string;
      v: string;
      pageviews: number;
      visits: number;
      visitors: number;
      actions: number;
    }[];
    const row = (g: string, d: string, v = '') =>
      rows.find((r) => r.g === g && r.d === d && r.v === v);
    expect(row('all', 'total')).toMatchObject({ pageviews: 4, visits: 2, visitors: 2 });
    expect(row('search', 'total')).toMatchObject({ pageviews: 2, visits: 1, visitors: 1 });
    expect(row('search', 'source', 'Google')).toMatchObject({ visits: 1 });
    expect(row('social', 'source', 'Instagram')).toMatchObject({ visits: 1 });
    expect(row('all', 'campaign', 'spring sale')).toMatchObject({ visits: 1 });
    expect(row('all', 'page', '/')).toMatchObject({ pageviews: 2 });
    expect(row('all', 'not_found', '/old-page')).toMatchObject({ pageviews: 1 });
    expect(row('all', 'device', 'Mobile')).toMatchObject({ visits: 2 });
    expect(row('search', 'action', 'lead')).toMatchObject({ actions: 1 });
    expect(row('all', 'action_source', 'lead|Google')).toMatchObject({ actions: 1 });

    // AS3.2: what the owner's Analytics page reads.
    const page = await request(testApp.app.getHttpServer())
      .get(`/api/v1/projects/${project.id}/analytics?range=7d&group=search`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(page.body).toMatchObject({
      group: 'search',
      totals: { visits: 1, visitors: 1, pageviews: 2 },
      groups: { all: 2, search: 1, social: 1 },
      searchSplit: { search: 1, ai: 0 },
    });
    expect(page.body.series).toHaveLength(7);
    expect(page.body.actions).toContainEqual({ kind: 'lead', count: 1, sources: [] });
    await request(testApp.app.getHttpServer())
      .get(`/api/v1/projects/${project.id}/analytics/live`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200, { now: 2 });
  });
  it('reviews the site, saves a page description, and redirects a broken link (ANALYTICS-SEO-PLAN AS4)', async () => {
    const api = request(testApp.app.getHttpServer());
    const auth = `Bearer ${ownerToken}`;
    const seo = () =>
      api.get(`/api/v1/projects/${project.id}/seo`).set('Authorization', auth).expect(200);
    const review = await seo();
    expect(review.body.published).toBe(true);
    // The 404 counted in the Analytics test above.
    expect(review.body.brokenLinks).toContainEqual({ path: '/old-page', hits: 1 });
    expect(review.body.findings.map((finding: { id: string }) => finding.id)).toContain(
      'broken:/old-page',
    );
    expect(review.body.redirects).toContainEqual(
      expect.objectContaining({
        fromPath: '/services',
        toPath: '/pool-cleaning',
        reason: 'rename',
      }),
    );

    await api
      .patch(`/api/v1/projects/${project.id}/seo/pages`)
      .set('Authorization', auth)
      .send({ path: '/pool-cleaning', description: 'Weekly pool cleaning in Austin.' })
      .expect(204);
    expect((await seo()).body.pages).toContainEqual(
      expect.objectContaining({
        path: '/pool-cleaning',
        description: 'Weekly pool cleaning in Austin.',
      }),
    );

    // A page can't redirect, and a loop or a missing target is refused.
    await api
      .post(`/api/v1/projects/${project.id}/seo/redirects`)
      .set('Authorization', auth)
      .send({ fromPath: '/pool-cleaning', toPath: '/' })
      .expect(422);
    await api
      .post(`/api/v1/projects/${project.id}/seo/redirects`)
      .set('Authorization', auth)
      .send({ fromPath: '/old-page', toPath: '/pool-cleaning' })
      .expect(204);
    expect((await seo()).body.brokenLinks).toEqual([]);
    expect(await deployments.rerenderLive(project.id, { force: true })).toBe('done');
    await waitFor(async () => (await get(siteA, '/old-page')).status === 301, 10_000);
    expect((await get(siteA, '/old-page')).headers.location).toBe('/pool-cleaning');
  });

  it('gives each address of a page its own share image', async () => {
    const files = await code.readFiles(project.id);
    const manifest = JSON.parse(files.get('site.json')!) as { pages: object[] };
    manifest.pages.push({
      path: '/c/:slug',
      render: 'app',
      file: 'src/pages/Card.tsx',
      title: 'A card',
      ogImage: 'https://files.example/cards/:slug.jpg',
    });
    const added = await code.applyEdits(
      project.id,
      project.userId,
      [
        {
          kind: 'write',
          path: 'src/pages/Card.tsx',
          content: 'export default function Card() {\n  return <p>Card</p>;\n}\n',
        },
        { kind: 'write', path: 'site.json', content: JSON.stringify(manifest) },
      ],
      { source: 'OWNER', summary: 'card page' },
    );
    expect(added).toMatchObject({ ok: true });
    await publish();
    const image = 'property="og:image" content="https://files.example/cards/8e8339.jpg"';
    const page = await get(siteA, '/c/8e8339').expect(200);
    expect(page.text).toContain(image);
    expect(page.text).toContain('/c/8e8339"/>');
    expect((await get(siteA, '/c/%22%3E%3Cb%3E').expect(200)).text).not.toContain(
      'files.example/cards/%22',
    );
    expect((await get(siteA, '/').expect(200)).text).not.toContain('files.example');
  });
});
