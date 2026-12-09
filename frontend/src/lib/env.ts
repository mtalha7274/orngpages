import { z } from 'zod';

const EnvSchema = z.object({
  VITE_API_BASE_URL: z.string().min(1).default('/api/v1'),
  VITE_ROOT_DOMAIN: z.string().min(1, 'ROOT_DOMAIN is missing from the root .env'),
  VITE_SITES_PORT: z.string().regex(/^\d*$/, 'SITES_PORT_PUBLIC must be a port number').default(''),
  VITE_SENTRY_DSN: z.union([z.literal(''), z.url()]).default(''),
  VITE_APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  /** SIGNUP-ABUSE-PLAN S5.3: the signup form's Turnstile widget; empty turns it off (dev, E2E). */
  VITE_TURNSTILE_SITE_KEY: z.string().default(''),
  /** ANALYTICS-SEO-PLAN AS8: shows "Continue with Google" (the backend needs its Google client keys). */
  VITE_GOOGLE_SIGN_IN: z.stringbool().default(false),
  /** ORNGBOT-APP-PLAN: the OrngBot app's origin (root .env ASSISTANT_APP_URL, set by vite.config.ts). */
  VITE_ASSISTANT_APP_URL: z.url().default('http://localhost:5177'),
});

export type Env = z.infer<typeof EnvSchema>;

const parsed = EnvSchema.safeParse(import.meta.env);

/** Human-readable validation errors, or null when the environment is valid. */
export const envError: string | null = parsed.success ? null : z.prettifyError(parsed.error);

if (envError && import.meta.env.PROD) {
  throw new Error(`Invalid environment configuration:\n${envError}`);
}

// With an invalid env in dev, main.tsx renders <EnvErrorScreen /> and never reads `env`.
export const env = (parsed.success ? parsed.data : {}) as Env;

export const isDev = env.VITE_APP_ENV === 'development';
