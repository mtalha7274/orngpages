import { z } from 'zod';

/**
 * OPEN-SOURCE-PLAN OS0.11, OS2.2: the optional services a self-hosted owner can set up with their own keys, on the Keys
 * page or in the env (the env wins). Each service is off, with the reason, until its keys are all there.
 */
export interface InstallKeyDef {
  /** The env name, the same on the Keys page. */
  name: string;
  label: string;
  /** Secrets are write-only: after saving, only their last four characters show. Others show in full. */
  secret: boolean;
  /** A PEM private key: a text box, not a line. */
  multiline?: boolean;
  placeholder?: string;
}

export interface InstallServiceDef {
  id: InstallServiceId;
  label: string;
  /** What it switches on, in one line. */
  what: string;
  /** Where to get the keys. */
  getUrl: string;
  getLabel: string;
  keys: InstallKeyDef[];
  /** Whether the Keys page offers a Test button. */
  testable: boolean;
}

export const INSTALL_SERVICE_IDS = [
  'ai',
  'email',
  'photos',
  'google',
  'github',
  'supabase',
] as const;
export type InstallServiceId = (typeof INSTALL_SERVICE_IDS)[number];

export const INSTALL_SERVICES: readonly InstallServiceDef[] = [
  {
    id: 'ai',
    label: 'AI',
    what: 'The builder chat and AI inside your apps.',
    getUrl: 'https://openrouter.ai/settings/keys',
    getLabel: 'OpenRouter keys',
    keys: [
      { name: 'AI_API_KEY', label: 'OpenRouter API key', secret: true, placeholder: 'sk-or-v1-…' },
    ],
    testable: true,
  },
  {
    id: 'email',
    label: 'Email',
    what: 'Lead alerts, password resets, and your apps’ sign-in and order emails.',
    getUrl: 'https://resend.com/api-keys',
    getLabel: 'Resend API keys',
    keys: [
      { name: 'RESEND_API_KEY', label: 'Resend API key', secret: true, placeholder: 're_…' },
      {
        name: 'EMAIL_FROM',
        label: 'Send from',
        secret: false,
        placeholder: 'Your Business <hello@yourdomain.com>',
      },
    ],
    testable: true,
  },
  {
    id: 'photos',
    label: 'Stock photos',
    what: 'Free photos the AI and you can put on your sites.',
    getUrl: 'https://www.pexels.com/api/new/',
    getLabel: 'Pexels API',
    keys: [{ name: 'PEXELS_API_KEY', label: 'Pexels API key', secret: true }],
    testable: true,
  },
  {
    id: 'google',
    label: 'Sign in with Google',
    what: 'A “Continue with Google” button on the sign-in page.',
    getUrl: 'https://console.cloud.google.com/apis/credentials',
    getLabel: 'Google Cloud credentials',
    keys: [
      { name: 'GOOGLE_OAUTH_CLIENT_ID', label: 'Client ID', secret: false },
      { name: 'GOOGLE_OAUTH_CLIENT_SECRET', label: 'Client secret', secret: true },
    ],
    testable: false,
  },
  {
    id: 'github',
    label: 'GitHub sync',
    what: 'Keep a project’s code in a GitHub repository, both ways.',
    getUrl: 'https://github.com/settings/apps/new',
    getLabel: 'New GitHub App',
    keys: [
      { name: 'GITHUB_APP_ID', label: 'App ID', secret: false },
      { name: 'GITHUB_APP_SLUG', label: 'App name in its URL', secret: false },
      { name: 'GITHUB_APP_CLIENT_ID', label: 'Client ID', secret: false },
      { name: 'GITHUB_APP_CLIENT_SECRET', label: 'Client secret', secret: true },
      { name: 'GITHUB_APP_WEBHOOK_SECRET', label: 'Webhook secret', secret: true },
      {
        name: 'GITHUB_APP_PRIVATE_KEY',
        label: 'Private key',
        secret: true,
        multiline: true,
        placeholder: '-----BEGIN RSA PRIVATE KEY-----',
      },
    ],
    testable: true,
  },
  {
    id: 'supabase',
    label: 'Supabase',
    what: 'Owners connect their own Supabase project as a backend for their apps.',
    getUrl: 'https://supabase.com/dashboard/org/_/apps',
    getLabel: 'Supabase OAuth apps',
    keys: [
      { name: 'SUPABASE_OAUTH_CLIENT_ID', label: 'Client ID', secret: false },
      { name: 'SUPABASE_OAUTH_CLIENT_SECRET', label: 'Client secret', secret: true },
    ],
    testable: false,
  },
];

export const INSTALL_KEY_NAMES: readonly string[] = INSTALL_SERVICES.flatMap((service) =>
  service.keys.map((key) => key.name),
);

export const InstallKeySourceSchema = z.enum(['env', 'app']);
export type InstallKeySource = z.infer<typeof InstallKeySourceSchema>;

export const InstallKeyStateSchema = z.object({
  name: z.string(),
  /** Null: not set anywhere. `env`: set in the environment (read-only here). `app`: saved on the Keys page. */
  source: InstallKeySourceSchema.nullable(),
  /** A secret's last four characters, or a plain value in full; null when not set. */
  preview: z.string().nullable(),
});
export type InstallKeyState = z.infer<typeof InstallKeyStateSchema>;

export const InstallServiceStateSchema = z.object({
  id: z.enum(INSTALL_SERVICE_IDS),
  /** Every key there: the service is on. */
  ready: z.boolean(),
  keys: z.array(InstallKeyStateSchema),
});
export type InstallServiceState = z.infer<typeof InstallServiceStateSchema>;

/** `GET /api/v1/install/keys`. */
export const InstallKeysResponseSchema = z.object({
  /** False without a master key (`SITE_SECRETS_KEYS`): keys can only be set in the env. */
  canStore: z.boolean(),
  services: z.array(InstallServiceStateSchema),
});
export type InstallKeysResponse = z.infer<typeof InstallKeysResponseSchema>;

/** `PUT /api/v1/install/keys/:name`. */
export const SetInstallKeyRequestSchema = z.object({ value: z.string().trim().min(1).max(10_000) });
export type SetInstallKeyRequest = z.infer<typeof SetInstallKeyRequestSchema>;

/** `POST /api/v1/install/keys/test/:service`. */
export const InstallKeyTestResultSchema = z.object({ ok: z.boolean(), message: z.string() });
export type InstallKeyTestResult = z.infer<typeof InstallKeyTestResultSchema>;
