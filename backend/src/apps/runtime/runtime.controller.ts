/* oxlint-disable no-await-in-loop -- Database transactions, dependent workflows and browser journeys require ordered operations. */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import type { Response } from 'express';
import type Redis from 'ioredis';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { MAX_COLLECTIONS, type AppCollection, type RuleRecord } from '@repo/shared/app';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { StorageService } from '../../storage/storage.service';
import { AppDbService } from '../app-db.service';
import { AppAllowanceService, assertRoom } from '../usage/app-allowance.service';
import { RuntimeAuthService, tokenHash } from './runtime-auth.service';
import { RuntimeDataService, type RuntimeCaller, type RuntimeSite } from './runtime-data.service';
import { Public } from '../../auth/public.decorator';
import { RuntimeSiteGuard, type RuntimeRequest } from './runtime-site.guard';
import { AppSiteService } from '../app-api/app-site.service';
import { stateGet, statePut } from './runtime-state';

const RecordBody = z.record(z.string(), z.unknown());
/** OFFER-PLAN OF6.3: writes a minute on a live app. */
const WRITES_PER_MINUTE = { caller: 30, project: 1_000 } as const;
const QuerySchema = z
  .object({
    where: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
      .optional(),
    // At most 100 rows a page, but a bigger ask is clamped, not refused: generated pages asked for 200 and 500 and
    // every list on them failed (Meet Nearby, 2026-10-16). `hasMore` tells the page there's more.
    limit: z
      .number()
      .int()
      .min(1)
      .transform((n) => Math.min(n, 100))
      .optional(),
    offset: z.number().int().min(0).max(100_000).optional(),
    sort: z.string().max(50).optional(),
  })
  .strict();
function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const v = schema.safeParse(body);
  // Say what's wrong ("limit: expected a number"): the page's own error message is all the owner and the AI see.
  if (!v.success)
    throw new BadRequestException(
      `Invalid request: ${v.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
        .join('; ')}`,
    );
  return v.data;
}

// Visitors of the owner's site, never owners: the API process's global JwtAuthGuard must not run here (preview
// routes live there). RuntimeSiteGuard resolves the project from the host instead.
@Public()
@Controller('_api/v1')
@UseGuards(RuntimeSiteGuard)
export class RuntimeController {
  constructor(
    private readonly data: RuntimeDataService,
    private readonly auth: RuntimeAuthService,
    private readonly db: AppDbService,
    private readonly storage: StorageService,
    private readonly sites: AppSiteService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly allowances: AppAllowanceService,
  ) {}
  private async caller(req: RuntimeRequest, write = false): Promise<RuntimeCaller> {
    if (write) {
      const expected = `${req.protocol}://${req.headers.host}`;
      if (req.headers.origin !== expected || req.headers['x-orngpages-app'] !== '1')
        throw new ForbiddenException('Invalid request origin');
    }
    const auth = await this.auth.user(req.runtimeSite, req);
    const identity = auth ? `user:${auth.id}` : `ip:${req.ip ?? req.socket.remoteAddress}`;
    const subject = tokenHash(`${req.runtimeSite.projectId}:${req.runtimeSite.env}:${identity}`);
    const count = (await this.redis.eval(
      `local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],60) end;return n`,
      1,
      `app-rate:${subject}`,
    )) as number;
    if (count > 120) throw new HttpException('Too many requests', 429);
    return { isOwner: false, now: new Date(), auth };
  }

  /**
   * OFFER-PLAN OF6.3: a live app's writes (new, changed or deleted records, actions, uploads), on top of `caller`'s
   * 120 requests a minute: 30 a minute per signed-in user or IP, and 1,000 a minute for the whole project. The
   * preview is the owner's own testing and isn't limited here.
   */
  private async writer(req: RuntimeRequest): Promise<RuntimeCaller> {
    const caller = await this.caller(req, true);
    const site = req.runtimeSite;
    if (site.env !== 'live') return caller;
    const identity = caller.auth
      ? `user:${caller.auth.id}`
      : `ip:${req.ip ?? req.socket.remoteAddress}`;
    for (const [key, max] of [
      [`app-writes:${tokenHash(`${site.projectId}:${identity}`)}`, WRITES_PER_MINUTE.caller],
      [`app-writes-site:${site.projectId}`, WRITES_PER_MINUTE.project],
    ] as const) {
      const count = Number(
        await this.redis.eval(
          `local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],60) end;return n`,
          1,
          key,
        ),
      );
      if (count > max)
        throw new HttpException('Too many changes at once. Try again in a minute.', 429);
    }
    return caller;
  }
  @Get('auth/me') async me(@Req() req: RuntimeRequest) {
    const site = req.runtimeSite;
    const demo = site.env === 'preview' ? await this.auth.demoMember(site) : null;
    return {
      user: (await this.caller(req)).auth,
      // Whether signing in emails a link (the kit's sign-in form says so), or signs a test account in at once.
      emailsLink: site.env === 'live' || site.definition.auth?.previewSignIn === 'email',
      // J5: the preview's demo member (the sample data's `$me`), which the builder's preview signs in as. Never live.
      ...(demo ? { demo: { id: demo.id, name: demo.name } } : {}),
    };
  }
  /** J5: the builder's preview signs in as the demo member at once (preview only; live sites have none). */
  @Post('auth/demo') @HttpCode(200) async demo(
    @Req() req: RuntimeRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.caller(req, true);
    if (req.runtimeSite.env !== 'preview') throw new ForbiddenException();
    return { ok: true, ...(await this.auth.demoSignIn(req.runtimeSite, req, res)) };
  }
  @Post('auth/request') @HttpCode(200) async login(
    @Req() req: RuntimeRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.caller(req, true);
    const { email } = parse(z.object({ email: z.email().max(254) }), body);
    // The preview signs in at once (RuntimeAuthService.previewSignIn) unless the owner turned on email confirmation
    // for it too; live sites always send an email.
    if (
      req.runtimeSite.env === 'preview' &&
      req.runtimeSite.definition.auth?.previewSignIn !== 'email'
    )
      return { ok: true, ...(await this.auth.previewSignIn(req.runtimeSite, email, req, res)) };
    for (const [category, subject, max] of [
      ['ip', req.ip ?? 'unknown', 8],
      ['recipient', email.toLowerCase(), 5],
      ['site', req.runtimeSite.projectId, 100],
    ] as const) {
      const key = `app-mail-rate:${category}:${tokenHash(`${req.runtimeSite.projectId}:${subject}`)}`;
      const count = Number(
        await this.redis.eval(
          `local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],3600) end;return n`,
          1,
          key,
        ),
      );
      if (count > max) return { ok: true };
    }
    const key = tokenHash(`${req.runtimeSite.projectId}:${email.toLowerCase()}`);
    const minuteKey = `app-login-rate:${key}`;
    if (!(await this.redis.set(minuteKey, '1', 'EX', 60, 'NX'))) return { ok: true };
    try {
      await this.auth.request(req.runtimeSite, email, req);
    } catch (error) {
      // A send that failed (the mail provider refused it) mustn't make the next try answer "sent" without sending.
      await this.redis.del(minuteKey).catch(() => undefined);
      throw error;
    }
    return { ok: true };
  }
  @Get('auth/verify') async verify(
    @Req() req: RuntimeRequest,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    await this.caller(req);
    if (!/^[0-9a-f]{64}$/.test(token ?? '')) throw new BadRequestException();
    await this.auth.verify(req.runtimeSite, token, req, res);
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect('/');
  }
  @Post('auth/logout') @HttpCode(200) async logout(
    @Req() req: RuntimeRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.caller(req, true);
    await this.auth.logout(req.runtimeSite, req, res);
    return { ok: true };
  }
  @Delete('auth/account') async removeAccount(
    @Req() req: RuntimeRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.caller(req, true);
    await this.auth.deleteAccount(req.runtimeSite, req, res);
    return { ok: true };
  }
  @Post('collections/:collection/query') @HttpCode(200) async query(
    @Req() req: RuntimeRequest,
    @Param('collection') name: string,
    @Body() body: unknown,
  ) {
    return this.data.query(
      await this.readSite(req.runtimeSite, name),
      name,
      parse(QuerySchema, body),
      await this.caller(req, true),
    );
  }
  /**
   * Where a collection's records are read from. The owner's content (products, a menu) is one set: the preview shows
   * the live records, which the owner and the AI manage. Visitor data stays separate per environment.
   */
  private async readSite(site: RuntimeSite, name: string): Promise<RuntimeSite> {
    return { ...site, env: await this.data.readEnv(site, name) };
  }
  @Get('collections/:collection/:id') async record(
    @Req() req: RuntimeRequest,
    @Param('collection') name: string,
    @Param('id') id: string,
  ) {
    parse(z.uuid(), id);
    const caller = await this.caller(req);
    const site = await this.readSite(req.runtimeSite, name);
    return this.db.withAppScope(site.projectId, site.env, async (s) =>
      this.data.serialize(
        s,
        this.data.collection(site, name),
        await this.data.getIn(s, site, name, id, caller),
        caller,
      ),
    );
  }
  @Post('collections/:collection') async create(
    @Req() req: RuntimeRequest,
    @Param('collection') name: string,
    @Body() body: unknown,
  ) {
    return this.data.mutate(
      req.runtimeSite,
      name,
      'create',
      parse(RecordBody, body),
      undefined,
      await this.writer(req),
    );
  }
  @Patch('collections/:collection/:id') async update(
    @Req() req: RuntimeRequest,
    @Param('collection') name: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    parse(z.uuid(), id);
    return this.data.mutate(
      req.runtimeSite,
      name,
      'update',
      parse(RecordBody, body),
      id,
      await this.writer(req),
    );
  }
  @Delete('collections/:collection/:id') async remove(
    @Req() req: RuntimeRequest,
    @Param('collection') name: string,
    @Param('id') id: string,
  ) {
    parse(z.uuid(), id);
    return this.data.mutate(req.runtimeSite, name, 'delete', {}, id, await this.writer(req));
  }
  @Post('actions/:action') @HttpCode(200) async action(
    @Req() req: RuntimeRequest,
    @Param('action') name: string,
    @Body() body: unknown,
  ) {
    const v = parse(
      z.object({ input: RecordBody, idempotencyKey: z.string().min(1).max(100) }),
      body,
    );
    const caller = await this.writer(req);
    try {
      return {
        result: await this.data.action(req.runtimeSite, name, v.input, v.idempotencyKey, caller),
      };
    } catch (error) {
      // An action is the project's own configuration: a step that can't run ("Unknown expression operation") is a
      // problem with this request, said in words the page can show, not an opaque 500.
      // Database errors stay 500s: their text is SQL, not something to show a visitor.
      if (
        error instanceof HttpException ||
        !(error instanceof Error) ||
        error.name === 'QueryFailedError'
      )
        throw error;
      throw new BadRequestException(`Action "${name}" failed: ${error.message}`);
    }
  }

  @Post('files') async upload(@Req() req: RuntimeRequest, @Body() body: unknown) {
    const caller = await this.writer(req);
    if (!caller.auth) throw new ForbiddenException();
    const value = parse(
      z.object({
        name: z.string().min(1).max(120),
        type: z.enum([
          'image/png',
          'image/jpeg',
          'image/webp',
          'image/gif',
          'application/pdf',
          'text/plain',
        ]),
        base64: z.string().max(1_400_000),
        collection: z.string().optional(),
        recordId: z.uuid().optional(),
      }),
      body,
    );
    if (Boolean(value.collection) !== Boolean(value.recordId))
      throw new BadRequestException('Collection and recordId must be supplied together');
    const bytes = Buffer.from(value.base64, 'base64');
    if (bytes.length > 1_000_000) throw new BadRequestException('Files must be under 1 MB');
    const id = uuidv7(),
      site = req.runtimeSite,
      key = `sites/${site.projectId}/app-files/${site.env}/${id}`;
    const allowance = await this.allowances.allowance(site.projectId, site.env);
    await this.db.withAppScope(site.projectId, site.env, async (s) => {
      await assertRoom(s, 'storageBytes', allowance, bytes.length);
      if (value.collection)
        await this.data.getIn(s, site, value.collection, value.recordId!, caller);
    });
    await this.storage.putObject('sites', key, bytes, value.type);
    await this.db.withAppScope(site.projectId, site.env, (s) =>
      statePut(s, 'file', id, {
        ...value,
        base64: undefined,
        key,
        owner: caller.auth!.id,
        size: bytes.length,
      }),
    );
    return { id, url: `/_api/v1/files/${id}` };
  }
  @Get('files/:id') async download(
    @Req() req: RuntimeRequest,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    parse(z.uuid(), id);
    const caller = await this.caller(req);
    const site = req.runtimeSite;
    const file = await this.db.withAppScope(site.projectId, site.env, async (s) => {
      const f = await stateGet<{
        key: string;
        owner: string;
        type: string;
        collection?: string;
        recordId?: string;
      }>(s, 'file', id);
      if (!f) throw new ForbiddenException();
      if (f.owner !== caller.auth?.id) {
        if (!f.collection || !f.recordId) throw new ForbiddenException();
        await this.data.getIn(s, site, f.collection, f.recordId, caller);
      }
      return f;
    });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type(file.type);
    if (!file.type.startsWith('image/')) res.setHeader('Content-Disposition', 'attachment');
    (await this.storage.getObjectStream('sites', file.key)).pipe(res);
  }
  /**
   * One live stream for a whole page: `live?c=expenses,members,settlements` carries every collection the page watches,
   * each change tagged with its collection (`data: {"collection":"expenses"}`). A page that watched four collections
   * used to hold four streams, and a reload or a second tab ran past the per-person cap.
   */
  @Get('live') async liveAll(
    @Req() req: RuntimeRequest,
    @Query('c') watched: unknown,
    @Res() res: Response,
  ) {
    const names =
      typeof watched === 'string'
        ? [...new Set(watched.split(',').filter(Boolean))].toSorted()
        : [];
    if (names.length === 0 || names.length > MAX_COLLECTIONS)
      throw new BadRequestException(
        `Invalid request: c: name 1 to ${MAX_COLLECTIONS} collections, separated by commas`,
      );
    await this.stream(req, res, names, false);
  }

  /** The per-collection stream app pages published before `live?c=` still open (their bundle is the deployment's). */
  @Get('live/:collection') async live(
    @Req() req: RuntimeRequest,
    @Param('collection') name: string,
    @Res() res: Response,
  ) {
    await this.stream(req, res, [name], true);
  }

  private existing(site: RuntimeSite, name: string): AppCollection | null {
    try {
      return this.data.collection(site, name);
    } catch {
      return null;
    }
  }

  private async stream(req: RuntimeRequest, res: Response, names: string[], legacy: boolean) {
    // Watched before anything awaits: a stream closed while it was being set up must still give its place back. (The
    // request's own 'close' fires once it's read, not when the visitor leaves; the response's and the socket's don't.)
    let closed = false;
    let wake: (() => void) | undefined;
    const onClose = () => {
      closed = true;
      wake?.();
    };
    res.on('close', onClose);
    req.socket.on('close', onClose);
    // A kept-alive socket outlives this request (a refused stream's 404 or 429 too): it mustn't collect listeners.
    const forget = () => req.socket.off('close', onClose);
    res.once('finish', forget);
    res.once('close', forget);
    const gone = () => closed || req.socket.destroyed;
    const initialCaller = await this.caller(req);
    const site = req.runtimeSite;
    // The environment each collection's changes come from (owner content in the preview: live's).
    const envs = new Map<'live' | 'preview', Set<string>>();
    for (const name of names) {
      // An unknown collection is a 404 before anything opens.
      this.data.collection(site, name);
      const env = (await this.readSite(site, name)).env;
      envs.set(env, (envs.get(env) ?? new Set()).add(name));
    }
    // Independent visitors behind the same router must not consume each other's live connection allowance.
    const connection = tokenHash(
      `${site.projectId}:${site.env}:${initialCaller.auth?.id ?? req.ip}`,
    );
    const lease = await openLiveLease(
      this.redis,
      `${legacy ? 'app-live-streams' : 'app-live-pages'}:${connection}`,
      legacy ? LIVE_STREAMS.legacy : LIVE_STREAMS.page,
    );
    if (!lease) throw new HttpException('Too many live connections', 429);
    const subscriber = this.redis.duplicate();
    try {
      if (gone()) return;
      await subscriber.subscribe(
        ...[...envs.keys()].map((env) => `app-events:${site.projectId}:${env}`),
      );
      subscriber.on('message', () => wake?.());
      const cursors = new Map(
        await Promise.all(
          [...envs.keys()].map(
            async (env) =>
              [
                env,
                resumeCursor(req, env, legacy) ??
                  (await this.db.withAppScope(site.projectId, env, async (s) =>
                    (
                      (await stateGet<{ next: string }>(s, 'counter', 'events'))?.next ?? '0'
                    ).padStart(20, '0'),
                  )),
              ] as const,
          ),
        ),
      );
      if (gone()) return;
      const resumed = [...envs.keys()].every((env) => resumeCursor(req, env, legacy) !== null);
      res.status(200).set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      // A page stream says whether it picked up where it left off (the browser sent its last id): only a fresh one
      // needs the page to re-read everything.
      res.write(
        legacy
          ? `event: ready\ndata: {}\n\n`
          : `id: ${cursorId(cursors)}\nevent: ready\ndata: ${JSON.stringify({ resumed })}\n\n`,
      );
      const started = Date.now();
      let renewed = started;
      // oxlint-disable-next-line no-unmodified-loop-condition -- The close callback updates closed.
      while (!closed && Date.now() - started < 60_000) {
        // Revalidate the session and permissions on every delivery and replay, not only at connection time.
        if (site.env === 'live') {
          const current = await this.sites.resolveCurrent(req.headers.host);
          if (!current || current.projectId !== site.projectId) break;
          site.definition = current.definition;
        }
        const auth = await this.auth.user(site, req);
        const caller: RuntimeCaller = { isOwner: false, auth, now: new Date() };
        const before = cursorId(cursors);
        const changes: { key: string; collection: string }[] = [];
        for (const [env, watching] of envs) {
          changes.push(
            ...(await this.db.withAppScope(site.projectId, env, async (s) => {
              const rows = await s.manager.query<
                { key: string; value: { collection: string; row: RuleRecord } }[]
              >(
                `SELECT key,value FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='event' AND key>$3 AND "expiresAt">now() ORDER BY key LIMIT 100`,
                [s.projectId, s.env, cursors.get(env)],
              );
              const allowed: { key: string; collection: string }[] = [];
              for (const row of rows) {
                cursors.set(env, row.key);
                const name = row.value.collection;
                if (!watching.has(name)) continue;
                // A collection the app no longer has (its schema changed) has nothing more to say.
                const collection = this.existing(site, name);
                if (
                  collection &&
                  (await this.data.allowed(s, collection, row.value.row, 'view', caller))
                )
                  allowed.push({ key: row.key, collection: name });
              }
              return allowed;
            })),
          );
        }
        if (legacy) {
          for (const { key } of changes) res.write(`id: ${key}\nevent: change\ndata: {}\n\n`);
        } else {
          // One change a collection a round: the page re-reads the collection, not each record.
          for (const collection of new Set(changes.map((change) => change.collection)))
            res.write(`event: change\ndata: ${JSON.stringify({ collection })}\n\n`);
          // An id with no data moves the browser's resume point without firing anything.
          const after = cursorId(cursors);
          if (after !== before) res.write(`id: ${after}\n\n`);
        }
        res.write(': heartbeat\n\n');
        if (Date.now() - renewed > LIVE_LEASE_MS / 3) {
          renewed = Date.now();
          await renewLiveLease(this.redis, lease);
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            wake = undefined;
            resolve();
          }, 1000);
          wake = () => {
            clearTimeout(timer);
            wake = undefined;
            resolve();
          };
          if (closed) wake();
        });
      }
    } finally {
      forget();
      await closeLiveLease(this.redis, lease).catch(() => undefined);
      await subscriber.quit().catch(() => subscriber.disconnect());
      if (res.headersSent) res.end();
      else if (!res.writableEnded) res.status(204).end();
    }
  }
}

/** Live streams a person may hold at once: a page holds one; pages published before `live?c=` hold one each
 * collection they watch. */
const LIVE_STREAMS = { page: 5, legacy: 12 } as const;
/** An open stream renews its place every few seconds; a process that died gives it back after this long. */
const LIVE_LEASE_MS = 30_000;

/** A place among a person's live streams (a sorted set scored by when each place lapses), or null when they're full. */
export async function openLiveLease(
  redis: Redis,
  key: string,
  max: number,
): Promise<{ key: string; id: string } | null> {
  const id = uuidv7();
  const opened = Number(
    await redis.eval(
      `local t=redis.call('TIME');local now=t[1]*1000+math.floor(t[2]/1000)
       redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now)
       if redis.call('ZCARD',KEYS[1])>=tonumber(ARGV[2]) then return 0 end
       redis.call('ZADD',KEYS[1],now+tonumber(ARGV[3]),ARGV[1])
       redis.call('PEXPIRE',KEYS[1],tonumber(ARGV[3]))
       return 1`,
      1,
      key,
      id,
      max,
      LIVE_LEASE_MS,
    ),
  );
  return opened === 1 ? { key, id } : null;
}

async function renewLiveLease(redis: Redis, lease: { key: string; id: string }): Promise<void> {
  await redis
    .eval(
      `local t=redis.call('TIME');local now=t[1]*1000+math.floor(t[2]/1000)
       redis.call('ZADD',KEYS[1],'XX',now+tonumber(ARGV[2]),ARGV[1])
       redis.call('PEXPIRE',KEYS[1],tonumber(ARGV[2]))
       return 1`,
      1,
      lease.key,
      lease.id,
      LIVE_LEASE_MS,
    )
    .catch(() => undefined);
}

async function closeLiveLease(redis: Redis, lease: { key: string; id: string }): Promise<void> {
  await redis.zrem(lease.key, lease.id);
}

/** A page stream's resume point: each environment's last event (`live:00000000000000000042;preview:…`). */
function cursorId(cursors: ReadonlyMap<string, string>): string {
  return [...cursors]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([env, key]) => `${env}:${key}`)
    .join(';');
}

function lastEventId(req: RuntimeRequest): string {
  const after = req.headers['last-event-id'] ?? req.query.after;
  return typeof after === 'string' ? after : '';
}

/** Where a reconnecting stream resumes in `env`: the per-collection stream's id is one key, a page stream's one per
 * environment. Null starts from now. */
function resumeCursor(req: RuntimeRequest, env: string, legacy: boolean): string | null {
  const supplied = lastEventId(req);
  if (legacy) return /^\d{20}$/.test(supplied) ? supplied : null;
  for (const part of supplied.split(';')) {
    const match = /^(live|preview):(\d{20})$/.exec(part);
    if (match && match[1] === env) return match[2]!;
  }
  return null;
}
