import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { type DynamicModule, Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppConfigService } from './app-config.service';
import { assertEnvGroups, type EnvGroupName } from './env.schema';

export function appEnv(): 'dev' | 'prod' {
  return process.env.APP_ENV === 'prod' ? 'prod' : 'dev';
}

/** APP_ENV (dev | prod) picks the file set. First file wins: backend/.env.<env> overrides the shared root .env.<env>. */
/** The domain of "Name <a@b.c>" or "a@b.c", lowercased; null when there's no address. */
function senderDomain(from: string | undefined): string | null {
  const address = from ? (/<([^>]+)>/.exec(from)?.[1] ?? from).trim() : '';
  const at = address.lastIndexOf('@');
  return at > 0 ? address.slice(at + 1).toLowerCase() : null;
}

/** OFFER-PLAN OF3.11: production needs `APP_EMAIL_FROM`, on a domain apart from `EMAIL_FROM`'s (not the same, a
 * subdomain or a parent of it). Without it, app mail would quietly go out from OrngPages' own domain (`mail.module`
 * falls back to `EMAIL_FROM`). */
export function assertSeparateAppSender(emailFrom: string, appEmailFrom: string | undefined): void {
  const app = senderDomain(appEmailFrom);
  if (!app) {
    throw new Error(
      'APP_EMAIL_FROM is required in production (app emails send from their own subdomain, e.g. hello@mail.orng.site).',
    );
  }
  const own = senderDomain(emailFrom);
  if (own && (app === own || app.endsWith(`.${own}`) || own.endsWith(`.${app}`))) {
    throw new Error(`APP_EMAIL_FROM (${app}) must not share EMAIL_FROM's domain (${own}).`);
  }
}

function envFilePaths(): string[] {
  return [
    join(__dirname, '..', '..', `.env.${appEnv()}`),
    join(__dirname, '..', '..', '..', `.env.${appEnv()}`),
  ];
}

/** DY4.1: the site-secrets master keys, kept out of the env files (so the `apps` container never gets them). */
export function siteSecretsFilePath(): string {
  return join(__dirname, '..', '..', `.site-secrets.${appEnv()}`);
}

/** One variable as the processes will see it: the real environment, then the env files in order. */
export function envValue(name: string): string | undefined {
  if (process.env[name] !== undefined) {
    return process.env[name];
  }
  for (const path of envFilePaths()) {
    const value = existsSync(path) ? parseEnv(readFileSync(path, 'utf8'))[name] : undefined;
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

/**
 * DY4.1: puts the master keys from `.site-secrets.<env>` into the environment. Done here rather than through
 * `envFilePath` because Nest never replaces a variable that's already set, and an earlier module's load of the env
 * files may have set it to an empty `SITE_SECRETS_KEYS=` copied from the example. A real, non-empty value (docker's
 * env_file) still wins.
 */
function loadSiteSecrets(): void {
  const path = siteSecretsFilePath();
  if (!existsSync(path)) {
    return;
  }
  for (const [name, value] of Object.entries(parseEnv(readFileSync(path, 'utf8')))) {
    if (
      // CODE-EXPORT-PLAN CE5.11: the GitHub App's private key can write to every installed repo, so it lives here too.
      (name.startsWith('SITE_SECRETS_') ||
        name.startsWith('STRIPE_APP_') ||
        name.startsWith('GITHUB_APP_') ||
        // EXTERNAL-BACKEND-PLAN EB2.5: with it, a stolen refresh token would reach owners' databases.
        name.startsWith('SUPABASE_OAUTH_')) &&
      !process.env[name]
    ) {
      process.env[name] = value;
    }
  }
}

interface AppConfigModuleOptions {
  /** Groups this process can't run without. Others are validated on first use. */
  requiredGroups: EnvGroupName[];
  /** DY4.1: also load `.site-secrets.<env>` (api and worker; never the internet-facing `apps`). */
  siteSecrets?: boolean;
}

@Global()
@Module({})
export class AppConfigModule {
  static forRoot({ requiredGroups, siteSecrets = false }: AppConfigModuleOptions): DynamicModule {
    if (siteSecrets) {
      loadSiteSecrets();
    }
    return {
      module: AppConfigModule,
      imports: [
        ConfigModule.forRoot({
          // Real env vars override the files.
          envFilePath: envFilePaths(),
        }),
      ],
      providers: [
        {
          provide: AppConfigService,
          // Validated while the app is created (not at import time) so runProcess can report problems cleanly.
          useFactory: () => {
            assertEnvGroups(process.env, requiredGroups);
            if (appEnv() === 'prod' && process.env.AI_FAKE_MODEL === 'true') {
              throw new Error('AI_FAKE_MODEL is for dev and E2E runs only.');
            }
            // OS2.2.1: a self-hosted owner may set the key on the Keys page instead (the chat is off until then).
            if (
              appEnv() === 'prod' &&
              requiredGroups.includes('ai') &&
              !process.env.AI_API_KEY &&
              process.env.SINGLE_OWNER !== 'true'
            ) {
              throw new Error('AI_API_KEY is required in production.');
            }
            // OFFER-PLAN OF3.11: app emails (sign-in links, order emails) never share OrngPages' own sending domain,
            // so a complaint about one app can't hurt account and billing mail.
            // OS2.2.1: a single-owner install sends both from the owner's one address (no shared reputation to guard).
            if (
              appEnv() === 'prod' &&
              process.env.EMAIL_FROM &&
              process.env.SINGLE_OWNER !== 'true'
            ) {
              assertSeparateAppSender(process.env.EMAIL_FROM, process.env.APP_EMAIL_FROM);
            }
            // ADMIN-PLAN A1.1: the example's placeholder secret would let anyone mint an admin session.
            if (
              appEnv() === 'prod' &&
              requiredGroups.includes('admin') &&
              process.env.ADMIN_JWT_SECRET?.startsWith('dev-only')
            ) {
              throw new Error(
                'ADMIN_JWT_SECRET must be a random secret in production (openssl rand -hex 32).',
              );
            }
            // DEPLOY-PLAN H1.13: with the admin sign-in on, production also checks Cloudflare Access tokens.
            if (
              appEnv() === 'prod' &&
              requiredGroups.includes('admin') &&
              process.env.ADMIN_EMAIL &&
              !(process.env.CF_ACCESS_TEAM_DOMAIN && process.env.CF_ACCESS_AUD)
            ) {
              throw new Error(
                'CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD are required in production when ADMIN_EMAIL is set.',
              );
            }
            return new AppConfigService(process.env);
          },
        },
      ],
      exports: [AppConfigService],
    };
  }
}
