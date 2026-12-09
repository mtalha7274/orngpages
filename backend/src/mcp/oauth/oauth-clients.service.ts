import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { fetchPublicText } from '../../chat/links/link-reader';
import { McpClientEntity } from '../../database/entities';
import { OAuthError } from './oauth-error';
import { redirectUriRefusal } from './redirect-uri';

/** Fetches a Client ID Metadata Document (overridden in tests, which can't reach a public address). */
export const CIMD_FETCHER = Symbol('CIMD_FETCHER');
export type CimdFetcher = (url: string) => Promise<{ finalUrl: string; body: string }>;

export const defaultCimdFetcher: CimdFetcher = (url) => fetchPublicText(url, { maxBytes: 64_000 });

/** How long a fetched metadata document is trusted before it's fetched again. */
const CIMD_MAX_AGE_MS = 24 * 3_600_000;
const MAX_REDIRECT_URIS = 10;

function cleanName(value: unknown, fallback: string): string {
  // oxlint-disable-next-line no-control-regex -- control characters are what's being removed
  const CONTROL = /[\u0000-\u001f\u007f]/g;
  const name = typeof value === 'string' ? value.replaceAll(CONTROL, '').trim() : '';
  return (name || fallback).slice(0, 80);
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2_000) return null;
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

function redirectUris(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_REDIRECT_URIS) {
    throw new OAuthError('invalid_redirect_uri', `Send 1 to ${MAX_REDIRECT_URIS} redirect_uris.`);
  }
  return value.map((uri) => {
    const refusal = typeof uri === 'string' ? redirectUriRefusal(uri) : 'is not a string';
    if (refusal) {
      throw new OAuthError('invalid_redirect_uri', `A redirect URI ${refusal}.`);
    }
    return uri as string;
  });
}

/** Whether a `client_id` is a metadata document URL (CIMD: https with a path). */
export function isMetadataUrl(clientId: string): boolean {
  try {
    const url = new URL(clientId);
    return url.protocol === 'https:' && url.pathname.length > 1 && !url.hash && !url.username;
  } catch {
    return false;
  }
}

/**
 * MCP-SERVER-PLAN 4.2: the apps that may ask. Dynamic Client Registration (RFC 7591, public clients only) and Client ID
 * Metadata Documents (the URL is the id; fetched with the link reader's SSRF guard, no redirects).
 */
@Injectable()
export class OAuthClientsService {
  private readonly logger = new Logger(OAuthClientsService.name);

  constructor(
    @InjectRepository(McpClientEntity) private readonly clients: Repository<McpClientEntity>,
    @Inject(CIMD_FETCHER) private readonly fetchCimd: CimdFetcher,
  ) {}

  async register(body: Record<string, unknown>): Promise<McpClientEntity> {
    const method = body.token_endpoint_auth_method;
    if (method !== undefined && method !== 'none') {
      throw new OAuthError(
        'invalid_client_metadata',
        'Only public clients are supported: token_endpoint_auth_method must be "none".',
      );
    }
    const grants = body.grant_types;
    if (
      grants !== undefined &&
      (!Array.isArray(grants) ||
        grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token'))
    ) {
      throw new OAuthError(
        'invalid_client_metadata',
        'Only authorization_code and refresh_token grants.',
      );
    }
    const uris = redirectUris(body.redirect_uris);
    return this.clients.save(
      this.clients.create({
        clientId: `opm_dcr_${randomBytes(16).toString('base64url')}`,
        kind: 'dcr',
        name: cleanName(body.client_name, new URL(uris[0]!).hostname || 'An app'),
        logoUri: httpsUrl(body.logo_uri),
        clientUri: httpsUrl(body.client_uri),
        redirectUris: uris,
      }),
    );
  }

  /** The app behind a `client_id`, fetching (or refreshing) a metadata document. Null when it's unknown. */
  async resolve(clientId: string): Promise<McpClientEntity | null> {
    if (typeof clientId !== 'string' || clientId.length === 0 || clientId.length > 2_000)
      return null;
    const known = await this.clients.findOne({ where: { clientId } });
    if (known?.kind === 'dcr' || !isMetadataUrl(clientId)) return known;
    if (
      known?.metadataFetchedAt &&
      Date.now() - known.metadataFetchedAt.getTime() < CIMD_MAX_AGE_MS
    ) {
      return known;
    }
    let document: Record<string, unknown>;
    try {
      const fetched = await this.fetchCimd(clientId);
      if (fetched.finalUrl !== clientId) throw new Error('redirected');
      document = JSON.parse(fetched.body) as Record<string, unknown>;
    } catch (error) {
      this.logger.warn(
        `mcp.cimd.fetch_failed host=${new URL(clientId).host} ${String(error).slice(0, 120)}`,
      );
      // A document that can't be fetched again keeps working from the copy we have, for a day more at most.
      return known && Date.now() - (known.metadataFetchedAt?.getTime() ?? 0) < 2 * CIMD_MAX_AGE_MS
        ? known
        : null;
    }
    if (document === null || typeof document !== 'object' || document.client_id !== clientId) {
      throw new OAuthError(
        'invalid_client',
        "The app's metadata document doesn't name itself as this client.",
      );
    }
    const fields = {
      kind: 'cimd' as const,
      name: cleanName(document.client_name, new URL(clientId).hostname),
      logoUri: httpsUrl(document.logo_uri),
      clientUri: httpsUrl(document.client_uri),
      redirectUris: redirectUris(document.redirect_uris),
      metadataFetchedAt: new Date(),
    };
    if (known) {
      await this.clients.update(known.id, fields);
      return Object.assign(known, fields);
    }
    try {
      return await this.clients.save(this.clients.create({ clientId, ...fields }));
    } catch {
      // Two first sign-ins at once: the other one saved it.
      return this.clients.findOne({ where: { clientId } });
    }
  }
}
