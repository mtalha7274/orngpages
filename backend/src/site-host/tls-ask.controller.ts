import { Controller, Get, Headers, Logger, Query, Res } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { DomainConnectionEntity } from '../database/entities';

const CACHE_MS = 60_000;
const MAX_CACHED = 5_000;

/** `GET /_internal/tls-ask` (B12.5): the on-demand TLS terminator's gate. Only ever called from inside the
 * hosting infrastructure, never by a browser — accepts a request only when it carries `TLS_ASK_SECRET` (header, or
 * the `secret` query from Caddy), the domain isn't one of our own hosts, and it has a `PARTIAL` or `CONNECTED`
 * connection, so certificates can't be issued for arbitrary domains someone points at the load balancer. Answers are cached for 60s, calls are rate limited, and every
 * denial is logged (B12.5.2). */
@Controller('_internal')
export class TlsAskController {
  private readonly logger = new Logger('tls-ask');
  private readonly answers = new Map<string, { allowed: boolean; expiresAt: number }>();

  constructor(
    @InjectRepository(DomainConnectionEntity)
    private readonly connections: Repository<DomainConnectionEntity>,
    private readonly config: AppConfigService,
  ) {}

  @Get('tls-ask')
  // Caddy asks from one address for every custom domain; the cache absorbs repeats.
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  async ask(
    @Query('domain') domain: string | undefined,
    @Headers('x-tls-ask-secret') headerSecret: string | undefined,
    // Caddy's `ask` can't send headers, so its URL carries the secret (`…/tls-ask?secret=…`; Caddy adds `domain`).
    @Query('secret') querySecret: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const { TLS_ASK_SECRET } = this.config.get('hosting');
    const secret = headerSecret ?? querySecret;
    if (secret !== TLS_ASK_SECRET || !domain) {
      this.logger.warn(`tls_ask.denied reason=${domain ? 'bad_secret' : 'no_domain'}`);
      res.status(404).end();
      return;
    }
    const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
    // DEPLOY-PLAN H1.12: our own hosts have Cloudflare origin certificates and must never get a Let's Encrypt one
    // through the public on-demand block.
    if (this.isOwnHost(normalized)) {
      this.logger.warn(`tls_ask.denied reason=own_host domain=${normalized}`);
      res.status(404).end();
      return;
    }
    const allowed = await this.isAllowed(normalized);
    if (!allowed) {
      this.logger.warn(`tls_ask.denied reason=not_connected domain=${normalized}`);
    }
    res.status(allowed ? 200 : 404).end();
  }

  private isOwnHost(domain: string): boolean {
    const { ROOT_DOMAIN, APP_URL, API_URL } = this.config.get('core');
    const own = [ROOT_DOMAIN, new URL(APP_URL).hostname, new URL(API_URL).hostname].map((host) =>
      host.toLowerCase(),
    );
    return own.some((host) => domain === host || domain.endsWith(`.${host}`));
  }

  private async isAllowed(domain: string): Promise<boolean> {
    const cached = this.answers.get(domain);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.allowed;
    }
    const connection = await this.connections.findOne({
      where: [{ hostname: domain }, { apexHostname: domain }],
    });
    const allowed =
      connection !== null && (connection.status === 'PARTIAL' || connection.status === 'CONNECTED');
    if (this.answers.size >= MAX_CACHED) {
      this.answers.delete(this.answers.keys().next().value!);
    }
    this.answers.set(domain, { allowed, expiresAt: Date.now() + CACHE_MS });
    return allowed;
  }
}
