/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  readonly VITE_SENTRY_DSN: string;
  readonly VITE_APP_ENV: 'development' | 'test' | 'staging' | 'production';
  /** SIGNUP-ABUSE-PLAN S5.3: Turnstile site key (public). Empty: no widget. */
  readonly VITE_TURNSTILE_SITE_KEY: string;
  /** Dev only: 'true' serves API calls from MSW handlers in the browser */
  /** Injected from the root .env by vite.config.ts */
  readonly VITE_ROOT_DOMAIN: string;
  /** Injected from the root .env by vite.config.ts */
  readonly VITE_SITES_PORT: string;
  /** Injected by vite.config.ts: Sentry release (SENTRY_RELEASE or commit SHA) */
  readonly VITE_RELEASE: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
