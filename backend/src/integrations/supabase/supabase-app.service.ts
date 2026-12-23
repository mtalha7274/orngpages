import { HttpException, Injectable, Logger } from '@nestjs/common';
import { PRODUCT_NAME } from '@repo/shared';
import { BACKEND_ERROR, type BackendErrorCode, SUPABASE_CALLBACK_PATH } from '@repo/shared/backend';
import { AppConfigService } from '../../config/app-config.service';
import { type MasterKeys, parseMasterKeys } from '../../secrets/site-secrets.crypto';
import { type SupabaseAppSettings, SupabaseApiError } from './supabase-api';

/** One failure as the error `code` the Supabase page and the AI's tools turn into the one thing to do. */
export function backendError(
  status: number,
  code: BackendErrorCode,
  message: string,
): HttpException {
  return new HttpException({ code, message }, status);
}

/** Supabase counts active free projects per person, over every organization they're in. */
const FREE_LIMIT_RE = /free (?:projects?|tier|plan)|maximum (?:limit|number)|project limit/i;

/** What a failed call to Supabase means for the person waiting on it. */
export function toBackendError(error: unknown): unknown {
  if (!(error instanceof SupabaseApiError)) return error;
  switch (error.kind) {
    case 'revoked':
      return backendError(
        409,
        BACKEND_ERROR.RECONNECT,
        'Your approval on Supabase ended. Connect Supabase again.',
      );
    case 'gone':
      return backendError(
        409,
        BACKEND_ERROR.SUPABASE_REFUSED,
        'That Supabase project isn’t there, or your Supabase account can’t open it.',
      );
    case 'scopes':
      return backendError(
        409,
        BACKEND_ERROR.RECONNECT,
        `${PRODUCT_NAME}’s app on Supabase is missing a permission${error.message ? ` (${error.message})` : ''}. That’s for whoever runs ${PRODUCT_NAME} to add; then connect Supabase again.`,
      );
    case 'denied':
      return backendError(
        409,
        BACKEND_ERROR.SUPABASE_REFUSED,
        `Your role in that Supabase organization doesn’t allow this. Ask its owner, or connect another one. (${error.message})`,
      );
    case 'refused':
      return FREE_LIMIT_RE.test(error.message)
        ? backendError(
            409,
            BACKEND_ERROR.FREE_LIMIT,
            'Supabase’s free plan allows 2 active projects. Pause or delete one on Supabase, use an existing one, or upgrade there.',
          )
        : backendError(409, BACKEND_ERROR.SUPABASE_REFUSED, `Supabase said: ${error.message}`);
    default:
      return backendError(
        503,
        BACKEND_ERROR.SUPABASE_BUSY,
        'Supabase isn’t answering. Try again in a minute.',
      );
  }
}

/**
 * EXTERNAL-BACKEND-PLAN EB2.5: our Supabase OAuth app. Off (`available: false`) without its two values, the master keys
 * that seal owners' tokens, or with the kill switch off.
 */
@Injectable()
export class SupabaseAppService {
  readonly logger = new Logger('supabase');
  readonly master: MasterKeys | null;

  constructor(private readonly config: AppConfigService) {
    const { SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT } = config.get('secrets');
    this.master = parseMasterKeys(SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT);
  }

  /** Read on each use, so keys saved on a self-hosted install's Keys page work at once. */
  get settings(): SupabaseAppSettings | null {
    const env = this.config.get('supabase');
    return env.SUPABASE_BACKEND_ENABLED &&
      env.SUPABASE_OAUTH_CLIENT_ID &&
      env.SUPABASE_OAUTH_CLIENT_SECRET
      ? {
          clientId: env.SUPABASE_OAUTH_CLIENT_ID,
          clientSecret: env.SUPABASE_OAUTH_CLIENT_SECRET,
        }
      : null;
  }

  get available(): boolean {
    return this.settings !== null && this.master !== null;
  }

  require(): { settings: SupabaseAppSettings; master: MasterKeys } {
    const settings = this.settings;
    if (!settings || !this.master) {
      throw backendError(
        503,
        BACKEND_ERROR.UNAVAILABLE,
        `Supabase isn’t set up on this ${PRODUCT_NAME} server.`,
      );
    }
    return { settings, master: this.master };
  }

  /** Where Supabase sends the owner back: must match the OAuth app's own list exactly. */
  get redirectUri(): string {
    return new URL(SUPABASE_CALLBACK_PATH, this.config.get('core').APP_URL).toString();
  }
}
