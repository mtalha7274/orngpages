import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65_535);
const positiveInt = z.coerce.number().int().positive();

/** A model id; empty counts as unset (the provider's default). */
/** An AI model id, required (`none` is accepted where a fallback can be turned off). */
const requiredModel = z.string().min(1, 'required: set it in the env file');
const csv = z.string().transform((value) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);

/**
 * Environment variables grouped by concern (BACKEND-PLAN §3).
 * Groups are validated when a process needs them, so e.g. `sites` boots without billing keys.
 */
export const envGroups = {
  core: z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'log', 'debug', 'verbose']).default('log'),
    API_PORT: port.default(3000),
    SITES_PORT: port.default(3001),
    /** DYNAMIC-SITES-PLAN DY1.5: the App API process (`/_api/*` on every site host). */
    APPS_PORT: port.default(3002),
    /** Operator rollout switch for generated interactive apps. Stores remain independently available. */
    INTERACTIVE_APPS_ENABLED: z.stringbool().default(false),
    /** CODE-EXPORT-PLAN CE9.2: the Code view and the download. False hides them (404); exported forms keep working. */
    CODE_EXPORT_ENABLED: z.stringbool().default(true),
    /** MCP-SERVER-PLAN MC2: the MCP server and its OAuth routes. False (the default): every one of them answers 404. */
    MCP_SERVER_ENABLED: z.stringbool().default(false),
    /** MC14.6: the token OpenAI's app submission asks for at `/.well-known/openai-apps-challenge`. Unset: 404. */
    OPENAI_APPS_CHALLENGE: z.string().trim().optional(),
    /** DY1.5: mount the App API in the `sites` process instead (development; or when there's no `apps` container). */
    APP_API_IN_SITES: z.stringbool().default(false),
    ROOT_DOMAIN: z.string().min(1),
    APP_URL: z.url(),
    API_URL: z.url(),
    /** Gates admin-only surfaces (Bull Board, Swagger docs) in non-dev, non-production environments. */
    ADMIN_BASIC_AUTH_USER: z.string().min(1).optional(),
    ADMIN_BASIC_AUTH_PASSWORD: z.string().min(1).optional(),
    MAX_PROJECTS_PER_USER: positiveInt.default(5),
    /** OPEN-SOURCE-PLAN OS1.1: one owner per install. Sign-up closes after the first account, which is also the
     * admin (signing in to the admin with the same email and password); needs billing and credits off. */
    SINGLE_OWNER: z.stringbool().default(false),
    /** OPEN-SOURCE-PLAN OS2.4: with SINGLE_OWNER, the code the first sign-up (the owner's) must give, so a stranger who
     * reaches a fresh install first can't claim it. `self-hosting/setup.sh` writes one. Unset: no code. */
    SETUP_CODE: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(8, 'must be at least 8 characters').optional(),
    ),
    /** OPEN-SOURCE-PLAN OS1.4: a single-owner install's one limit, the most its live files may take in GB (visitors'
     * uploads and the owner's photos, all projects). Unset: no limit. Plans set it on the hosted product. */
    UPLOADS_LIMIT_GB: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().positive().optional(),
    ),
    /** OPEN-SOURCE-PLAN OS5: the builder's Terminal (ttyd in the project's folder, behind the owner's sign-in). Only a
     * self-hosted single-owner install can turn it on; the hosted edition never loads it. */
    TERMINAL_ENABLED: z.stringbool().default(true),
    /** OS5.1: where each project's folder is written (`<dir>/<projectId>`). Empty: `~/orngpages-projects`. */
    TERMINAL_PROJECTS_DIR: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    /** OS5.2: the ttyd program (a name on PATH, or a full path). */
    TERMINAL_TTYD_PATH: z.string().min(1).default('ttyd'),
    /** OS5.2: the shell ttyd starts. Empty: `$SHELL`, else /bin/bash. */
    TERMINAL_SHELL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    /** OS5.3: the shell's HOME, where Claude Code and Codex keep their sign-in. Empty: the app's own HOME (natively,
     * yours, so the login you already have is shared). The Docker setup points it at a volume. */
    TERMINAL_HOME: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    /** OS5.2: a terminal with no traffic for this long is stopped (its folder stays). */
    TERMINAL_IDLE_MINUTES: positiveInt.default(30),
    /** OS5 (2026-12-10): the terminal container's Unix socket (Docker). Its tmux runs the shells, so restarting or
     * updating the api keeps them. Empty: tmux runs next to the app. */
    TERMINAL_TMUX_HOST: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    /** OS5 (2026-12-10): this install's MCP server as the terminal's Claude Code and Codex reach it. Empty:
     * `http://127.0.0.1:<API_PORT>/mcp` (the terminal runs next to the api). */
    TERMINAL_MCP_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.url().optional(),
    ),
  }),
  db: z.object({
    DATABASE_URL: z.url(),
    /** B14.3.2: caps how many connections one process opens to the pooler/Postgres. */
    DB_POOL_SIZE: positiveInt.default(10),
    /** B14.3.2: a runaway query gets killed rather than holding a connection (and a row lock) forever. */
    DB_STATEMENT_TIMEOUT_MS: positiveInt.default(10_000),
    /** DYNAMIC-SITES-PLAN DY1.4: the `orngpages_app` login (RLS, app tables only) for `withAppScope`. Unset: the main
     * login switches to that role per transaction instead. Required by the `apps` process in production. */
    APP_DATABASE_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.url().optional(),
    ),
    APP_DB_POOL_SIZE: positiveInt.default(5),
  }),
  redis: z.object({
    REDIS_URL: z.url(),
  }),
  auth: z.object({
    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    /** B14.1.4: set during a secret rotation so tokens signed with the outgoing secret still verify until
     * they naturally expire (`JWT_ACCESS_TTL`) — remove once that window has passed. */
    JWT_ACCESS_SECRET_PREVIOUS: z.string().min(32, 'must be at least 32 characters').optional(),
    JWT_ACCESS_TTL: z.string().default('15m'),
    REFRESH_TOKEN_TTL_DAYS: positiveInt.default(30),
    COOKIE_SECURE: z.stringbool().default(false),
    /** S6.3: between two "resend verification" emails, and how many an account may get per hour. */
    RESEND_VERIFICATION_COOLDOWN_SECONDS: positiveInt.default(60),
    RESEND_VERIFICATION_MAX_PER_HOUR: positiveInt.default(5),
    /**
     * ANALYTICS-SEO-PLAN AS8: "Continue with Google" (the web client in the Google Cloud project, scopes
     * `openid email profile`). Its redirect URI is `<APP_URL>/api/v1/auth/google/callback`. Empty: Google sign-in is
     * off (the frontend hides the button with `VITE_GOOGLE_SIGN_IN`).
     */
    GOOGLE_OAUTH_CLIENT_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    GOOGLE_OAUTH_CLIENT_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    /**
     * ORNGBOT-AUTH-PLAN BS-U1: OrngBot's own web client (its redirect URI is
     * `<ASSISTANT_APP_URL>/api/v1/auth/google/callback`). Both empty: OrngBot uses OrngPages' client above.
     */
    GOOGLE_OAUTH_BOT_CLIENT_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    GOOGLE_OAUTH_BOT_CLIENT_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
  }),
  ai: z.object({
    /** The API key of the active AI provider (`src/ai/providers/active.ts`). Required in prod; in dev and tests the
     * app boots without it (tests use scripted models) and a real AI call fails with a clear log line. */
    AI_API_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    /** Model ids per lane. Every AI setting below is required: the env files are the only source, no code defaults
     * (you, 2026-11-10). */
    /** AI-COST-PLAN Q2/Q4: the quick and ask lanes (pointed edits, text, colours, questions, leads). */
    AI_MODEL_CHAT: requiredModel,
    /** Takes a chat call when `AI_MODEL_CHAT` is rate-limited or overloaded. `none` turns it off. */
    AI_MODEL_CHAT_FALLBACK: requiredModel,
    /** The build lane: redesigns, new pages and sections. A stronger model; design work needs it. */
    AI_MODEL_BUILD: requiredModel,
    /** Takes a build call when `AI_MODEL_BUILD` is rate-limited or at capacity. `none` turns it off. */
    AI_MODEL_BUILD_FALLBACK: requiredModel,
    /** AI-SETTINGS-PLAN AM2: chat, build and planner calls when the owner picks Capable in the chat (GLM 5.3). */
    AI_MODEL_CAPABLE: requiredModel,
    /** Takes a Capable call when `AI_MODEL_CAPABLE` is busy (DeepSeek V4 Pro, AM0.2). `none` turns it off. */
    AI_MODEL_CAPABLE_FALLBACK: requiredModel,
    /** The router, chat titles and summaries. */
    AI_MODEL_UTILITY: requiredModel,
    /** Turns with images (owner screenshots, the visual check) when the text models can't see them. */
    AI_MODEL_VISION: requiredModel,
    /** BUILDER-QUALITY-PLAN BQ6.3: the visual check's reviewer. GLM 5.3 Flash by default; `x-ai/grok-4.3`
     * sees layout and polish better at about 2 cents a check of 6 screenshots. */
    AI_MODEL_REVIEW: requiredModel,
    /** FOLLOW-THROUGH-PLAN T6: writes the first build's brief, a stronger writer than the build model. */
    AI_MODEL_PLANNER: requiredModel,
    /** T6 / BUILD-DEPTH-PLAN BD1: a project's first build starts from the planner's plan, steps and brief (shown to
     * the owner, then built step by step); off, the build model works from the owner's message and two design
     * directions. */
    AI_PLANNER: z.stringbool(),
    /** BUILDER-QUALITY-PLAN BQ4.4: a first build starts from a design pack (theme, layout, sections, photos) instead of
     * the blank starter. Off, it starts blank and picks between two directions as before (for A/B runs, BQ9). */
    AI_DESIGN_PACKS: z.stringbool(),
    /** Reasoning effort per lane; empty sends nothing, for models that reject the setting. AGENT-QUALITY-PLAN AQ2.2:
     * `medium` for the chat lanes and `high` for design work (were `none` and `medium`). GLM 5.3 always reasons and
     * is tuned to think hard on agent work (Z.ai's default effort is `max`); `none` reached it as `low`, a few
     * tokens of thought before copying exact code into an edit. For Grok 4.3, `none` is still the cheap setting. */
    AI_REASONING_EFFORT: z.enum(['', 'none', 'low', 'medium', 'high']),
    AI_REASONING_EFFORT_BUILD: z.enum(['', 'none', 'low', 'medium', 'high']),
    AI_REASONING_EFFORT_UTILITY: z.enum(['', 'none', 'low', 'medium', 'high']),
    /** B6.6.2: whether the chat model can look at images; attachments are described in text when not. */
    AI_MODEL_CHAT_VISION: z.stringbool(),
    /** F13.5.7: a rule-based stand-in model for the Playwright suite (`src/ai/scripted-model.ts`). Refused in prod. */
    AI_FAKE_MODEL: z.stringbool(),
    /** AI-COST-PLAN Q3.3: after design work, show the model screenshots of the page for one fix pass. Needs a
     * Playwright Chromium in the worker; skipped (logged once) without one. */
    AI_VISUAL_REVIEW: z.stringbool(),
    /** A3.6 / AI-COST-PLAN Q1.2: max model calls in one turn, shared by retries and nudges. */
    AI_MAX_STEPS: positiveInt,
    /** §7.2: compact a chat once its context passes this fraction of the input budget. */
    AI_COMPACT_AT: z.coerce.number().min(0.2).max(0.95),
    /** Context window for model ids `model-catalog.ts` doesn't know; `none` uses the catalog's. */
    AI_CONTEXT_WINDOW_OVERRIDE: z
      .string()
      .refine(
        (value) => value === 'none' || /^[1-9]\d*$/.test(value),
        'a positive whole number, or none',
      )
      .transform((value) => (value === 'none' ? undefined : Number(value))),
    /** How long a finished run's event log stays replayable. */
    AGENT_RUN_STREAM_TTL_SECONDS: positiveInt,
    /** Concurrent agent runs per worker process. */
    AGENT_WORKER_CONCURRENCY: positiveInt,
    /** Hard cap on one call's input (Q2 lanes aim far lower: quick ≤ 8k, build ≤ 30k). */
    AI_MAX_INPUT_TOKENS: positiveInt,
    /** CHAT-BUILDER-PLAN Y7.5: the build lane's cap. A multi-page build can pass 40k, and trimming mid-build drops
     * the code it just wrote and its build errors, which costs more calls than it saves. */
    AI_MAX_INPUT_TOKENS_BUILD: positiveInt,
    /** FOLLOW-THROUGH-PLAN T1.6: the quick and ask lanes hand over to the build lane by themselves when they can't
     * do the job (a new page). Off: only the model asks for the switch. */
    AI_AUTO_SWITCH: z.stringbool(),
    /** FOLLOW-THROUGH-PLAN T7.2: the provider's host rules (fast, full-precision hosts that keep no data). Off if a
     * new model has no host that meets them. */
    AI_PROVIDER_ROUTING: z.stringbool(),
    /** ORNGBOT-PLAN §9: the chat assistant's answers on Default's Fast. GLM 5.3 Flash (BP0.13). */
    AI_MODEL_ASSISTANT: requiredModel,
    /** ORNGBOT-PRICING-PLAN BP0.13: answers on Default's Most capable. GLM 5.3. */
    AI_MODEL_ASSISTANT_CAPABLE: requiredModel,
    /** ORNGBOT-APP-PLAN BA0.7: OrngBot's embedder, through the same OpenRouter key. */
    AI_MODEL_EMBEDDING: z.string().min(1),
    AI_REASONING_EFFORT_ASSISTANT: z.enum(['', 'none', 'low', 'medium', 'high']),
    /** AI-KEYS-PLAN AK9.1: AI inside owners' apps and their AI keys, paid from their credits. GLM 5.3 Flash (text
     * and images). Off: the capability isn't offered and both doors answer 404 (AK6.4). */
    AI_APP_ENABLED: z.stringbool(),
    AI_MODEL_APP: requiredModel,
    AI_REASONING_EFFORT_APP: z.enum(['', 'none', 'low', 'medium', 'high']),
    /** AK6.3: one call's answer at most, and all of its text input together. */
    AI_APP_MAX_OUTPUT_TOKENS: positiveInt,
    AI_APP_MAX_INPUT_CHARS: positiveInt,
    /** AK3.4: a call starts only with at least this many credits on the owner's account. */
    AI_APP_MIN_CREDITS: z.coerce.number().positive(),
    /** AK6.1, AK6.2: calls a minute per key, and per visitor on a site; a task's visitor day limit when it sets none. */
    AI_APP_KEY_RPM: positiveInt,
    AI_APP_VISITOR_PER_MINUTE: positiveInt,
    AI_APP_VISITOR_PER_DAY: positiveInt,
    /** AK5.4: the most an account's apps and keys may spend in a day (its own counter, apart from the builder's). */
    AI_APP_DAILY_COST_LIMIT_USD: z.coerce.number().positive(),
    /** AK2.4: live secret keys per project. */
    AI_APP_KEYS_PER_PROJECT: positiveInt,
  }),
  storage: z.object({
    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().default('auto'),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_BUCKET_ASSETS: z.string().min(3),
    S3_BUCKET_SITES: z.string().min(3),
    ASSETS_PUBLIC_BASE_URL: z.url(),
  }),
  mail: z.object({
    /** Every email goes through APIs over HTTPS (Resend, and Mailtrap for reminders), never SMTP: SMTP ports are
     * blocked on many networks. */
    /** OPEN-SOURCE-PLAN OS2.2.1: optional; without it (or a key saved on a self-hosted install's Keys page) no email
     * is sent, and what needs one says so. */
    RESEND_API_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    EMAIL_FROM: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(3).optional(),
    ),
    /** Z14.8: the address billing emails name for questions, and where answers to our emails go (their Reply-To).
     * Empty: EMAIL_FROM's address. */
    SUPPORT_EMAIL: z.email().optional(),
    /** ORNGBOT-AUTH-PLAN BS0.7: the sender name on OrngBot accounts' emails, from EMAIL_FROM's address. Empty: the
     * OrngBot product name. */
    MAIL_FROM_NAME_BOT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(1).max(70).optional(),
    ),
    /** ORNGBOT-REBRAND-PLAN BR1.3: the bot accounts' own sender, on the bot product's own sending domain
     * ("Kybot <hello@notify.kybot.dev>"). Empty: EMAIL_FROM's address under the bot product's name. */
    ASSISTANT_EMAIL_FROM: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(3).optional(),
    ),
    /** BR1.3: where replies to the bot accounts' emails go. Empty: no Reply-To. */
    ASSISTANT_EMAIL_REPLY_TO: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.email().optional(),
    ),
    /** DYNAMIC-SITES-PLAN DY3.7 (Q14), OFFER-PLAN OF3.10: app emails (sign-in links, order emails) come from a
     * separate sending subdomain, so a spam complaint about one app can't hurt OrngPages' own mail.
     * "hello@mail.example.com"; empty: EMAIL_FROM (dev only: production refuses to start, OF3.11). */
    APP_EMAIL_FROM: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(3).optional(),
    ),
    /** Outside production, email is only delivered to these (comma-separated addresses, or `@domain` for a whole
     * domain); the rest is skipped and logged. Empty: development delivers nothing. */
    DEV_EMAIL_ALLOWLIST: z.string().optional(),
  }),
  billing: z
    .object({
      /** Plans and payments (the hosted product's, OS0.2): its keys are in `cloud/config/cloud-env.ts`. */
      BILLING_ENABLED: z.stringbool().default(true),
      /** Read here too (it lives in `core`) so the check below can refuse billing in a single-owner install. */
      SINGLE_OWNER: z.stringbool().default(false),
      /** Live sites while billing is off (dev). With billing on, the plan decides (P1.4). */
      MAX_PUBLISHED_SITES_PER_SUBSCRIPTION: positiveInt.default(1),
    })
    .refine((billing) => !billing.SINGLE_OWNER || !billing.BILLING_ENABLED, {
      message: 'SINGLE_OWNER=true needs BILLING_ENABLED=false (OS1.2)',
    }),
  stock: z.object({
    /** OPEN-SOURCE-PLAN OS2.2.1: optional; without it there are no stock photos. */
    PEXELS_API_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
  }),
  hosting: z.object({
    SITES_CNAME_TARGET: z.string().min(1),
    SITES_IPV4: z.ipv4(),
    /** Empty: none (OS2.1: a self-hosted install's compose file always passes it). */
    SITES_IPV6: z.preprocess((value) => (value === '' ? undefined : value), z.ipv6().optional()),
    DNS_RESOLVERS: csv.default(['1.1.1.1', '8.8.8.8', '9.9.9.9']),
    TLS_ASK_SECRET: z.string().min(16, 'must be at least 16 characters'),
    /** PREVIEW-PLAN V1: the builder's real-URL preview is served by the API at `<token>--preview.ROOT_DOMAIN`, one level
     * deep so the `*.ROOT_DOMAIN` certificate covers it (DEPLOY-PLAN H4.3). Set this only in dev
     * (`preview.localhost`): previews are then `<token>.PREVIEW_ROOT_DOMAIN`. Leave it unset in production. */
    PREVIEW_ROOT_DOMAIN: z.string().min(1).optional(),
    /** Signs preview addresses. Empty: derived from TLS_ASK_SECRET. */
    PREVIEW_TOKEN_SECRET: z.string().min(16, 'must be at least 16 characters').optional(),
    /** Publish jobs (builds, uploads, screenshots) the worker runs at once. DEPLOY-PLAN H1.14: 2 on the 4 GB server. */
    PUBLISH_WORKER_CONCURRENCY: positiveInt.default(4),
  }),
  /** ANALYTICS-SEO-PLAN AS2: everything optional, so every process that counts can read it. */
  /** ORNGBOT-PLAN: the chat assistant any business can add to any website. */
  assistant: z.object({
    /** §13: the operator switch. Off, every assistant route answers 404, the popup script is empty and jobs idle;
     * on, every OrngBot account can use it (ORNGBOT-AUTH-PLAN BS0.5; an admin stops one by suspending it). */
    ASSISTANT_ENABLED: z.stringbool().default(false),
    /** ORNGBOT-APP-PLAN: the OrngBot app's origin (root .env, like APP_URL). OrngBot accounts' emails link there, and
     * auth requests from it sign in OrngBot accounts with their own cookie (ORNGBOT-AUTH-PLAN BS1.4, BS2.2). */
    ASSISTANT_APP_URL: z.url().default('http://localhost:5177'),
    /** ORNGBOT-APP-PLAN BA7.4: where the worker reaches the api for OrngBot's public API (`http://api:3000` in
     * production). Empty: `http://127.0.0.1:<API_PORT>`. */
    API_INTERNAL_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.url().optional(),
    ),
    /** OPEN-SOURCE-PLAN OS0.7, ORNGBOT-REBRAND-PLAN BR1.5: another server's chatbot that projects connect to
     * (self-hosted: the live one, `https://kybot.dev`): "Connect with …", its public API and its popup all go there,
     * and the bots are paid on the owners' plans there. Empty: this server's own (`ASSISTANT_ENABLED`). */
    CHATBOT_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.url({ protocol: /^https?$/ }).optional(),
    ),
    /** BR1.5: `CHATBOT_URL`'s old name, still read when `CHATBOT_URL` is unset (the log warns). */
    ORNGBOT_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.url({ protocol: /^https?$/ }).optional(),
    ),
    /** OB0.8: the host outside sites load the popup from (`<label>.ROOT_DOMAIN`, a reserved label). */
    ASSISTANT_WIDGET_LABEL: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .default('widget'),
    /** ORNGBOT-REBRAND-PLAN BR1.4: the popup's full host, on the bot product's own domain (`widget.kybot.dev`).
     * Empty: `<ASSISTANT_WIDGET_LABEL>.<ROOT_DOMAIN>`. */
    ASSISTANT_WIDGET_HOST: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/)
        .optional(),
    ),
  }),
  analytics: z.object({
    /**
     * ANALYTICS-SEO-PLAN AS2.2: a DB-IP Lite country file (`.mmdb`, CC BY 4.0) for visitors on custom domains. Empty:
     * those visits have no country (sites on our subdomains use Cloudflare's header).
     */
    GEOIP_COUNTRY_DB: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
  }),
  cdn: z.object({
    CLOUDFLARE_API_TOKEN: z.string().min(1).optional(),
    CLOUDFLARE_ZONE_ID: z.string().min(1).optional(),
    /**
     * ANALYTICS-SEO-PLAN AS1.8: one platform key for IndexNow (Bing, Yandex and others hear about changed pages at
     * once). 8 to 128 letters, digits or dashes; served at `/<key>.txt` on every site. Empty: IndexNow is off (dev).
     */
    INDEXNOW_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .regex(/^[A-Za-z0-9-]{8,128}$/)
        .optional(),
    ),
  }),
  /** DYNAMIC-SITES-PLAN DY3: stores. */
  store: z.object({
    /** Signs buyers' order links (`/order?o=…&t=…`). At least 32 random characters; changing it breaks old links. */
    STORE_LINK_SECRET: z.string().min(32, 'must be at least 32 characters'),
  }),
  /**
   * DYNAMIC-SITES-PLAN §16, DY4.1: the master keys that encrypt owners' secrets (their Stripe keys). Not in the env
   * files: `backend/.site-secrets.<env>` (packed into the env vault), loaded by the api and the worker only (never the internet-
   * facing `apps` process). Unset: card payments can't be connected. `docs/runbooks/site-secrets.md`.
   */
  secrets: z.object({
    /** `v1:<base64 of 32 random bytes>,v2:…` (`openssl rand -base64 32`). Old versions stay until rotated away. */
    SITE_SECRETS_KEYS: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().optional(),
    ),
    /** The version new secrets are encrypted with, e.g. `v1`. */
    SITE_SECRETS_CURRENT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().optional(),
    ),
  }),
  /**
   * STORE-LEGAL-REVIEW §3: owners connect their Stripe through our Stripe App (OAuth), with a pasted restricted key only
   * as the fallback. In `backend/.site-secrets.<env>` with the master key (api and worker only): the app's secret key
   * can act on every account that installed it. All unset: owners paste a key, as before.
   */
  stripeApp: z.object({
    /** The app's OAuth client id (`ca_…`), from the app's settings in Stripe. */
    STRIPE_APP_CLIENT_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().startsWith('ca_').optional(),
    ),
    /** Our own Stripe account's secret key (dev: test mode, prod: live), for exchanging and refreshing tokens. */
    STRIPE_APP_SECRET_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .regex(/^(?:sk|rk)_(?:live|test)_/)
        .optional(),
    ),
    /** The signing secret of the webhook on our account that listens to events on connected accounts. */
    STRIPE_APP_WEBHOOK_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().startsWith('whsec_').optional(),
    ),
    /** The install link: the External test link on dev, the public one in production. */
    STRIPE_APP_AUTHORIZE_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().url().default('https://marketplace.stripe.com/oauth/v2/authorize'),
    ),
  }),
  spam: z.object({
    TURNSTILE_SITE_KEY: z.string().min(1).optional(),
    TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
    /** SECURITY-FIXES-PLAN SF1.9: the scam check at publish. `report` checks and logs, `enforce` also blocks and
     * holds. Off restores publishing as it was. */
    SAFETY_CHECK_MODE: z.enum(['off', 'report', 'enforce']).default('off'),
  }),
  /** EXPERIENCE-PLAN U5.3/U8.4: lead alerts beyond email. Each channel is off until its keys are set. */
  alerts: z.object({
    /** Web push (`npx web-push generate-vapid-keys`). */
    VAPID_PUBLIC_KEY: z.string().min(1).optional(),
    VAPID_PRIVATE_KEY: z.string().min(1).optional(),
    /** A contact for push services, e.g. mailto:hello@orng.site. */
    VAPID_SUBJECT: z.string().min(1).default('mailto:hello@example.com'),
    /** SMS and WhatsApp through Twilio (paid per message; owners opt in). */
    TWILIO_ACCOUNT_SID: z.string().min(1).optional(),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
    /** An SMS-capable number, e.g. +14155550100. */
    TWILIO_SMS_FROM: z.string().min(1).optional(),
    /** A WhatsApp sender, e.g. +14155238886 (Twilio's sandbox) or an approved number. */
    TWILIO_WHATSAPP_FROM: z.string().min(1).optional(),
    /** SMS/WhatsApp alerts one owner can get per calendar month (they cost us per message). */
    ALERT_MESSAGES_PER_MONTH: z.coerce.number().int().nonnegative().default(100),
  }),
  /** ADMIN-PLAN A1.1: the operator dashboard. One fixed, shared login; the admin API answers 404 until all three
   * backend values are set. `ADMIN_URL` (root .env) is the dashboard's origin (`admin.<domain>` in prod). */
  admin: z.object({
    ADMIN_URL: z.url().default('http://localhost:5174'),
    ADMIN_EMAIL: z.preprocess((value) => (value === '' ? undefined : value), z.email().optional()),
    /** argon2id hash from `pnpm --filter @repo/backend admin:hash '<password>'`, single-quoted in the env file. */
    ADMIN_PASSWORD_HASH: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().startsWith('$argon2', 'must be an argon2 hash (pnpm admin:hash)').optional(),
    ),
    ADMIN_JWT_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(32, 'must be at least 32 characters').optional(),
    ),
    /** How long an admin sign-in lasts. */
    ADMIN_SESSION_HOURS: positiveInt.default(8),
    /** DEPLOY-PLAN H1.13: Cloudflare Access in front of the admin (`<team>.cloudflareaccess.com` and the application's
     * AUD tag). Set, every admin API call must carry a valid Access token. Required in production. */
    CF_ACCESS_TEAM_DOMAIN: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().optional(),
    ),
    CF_ACCESS_AUD: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().optional(),
    ),
  }),
  /**
   * CODE-EXPORT-PLAN CE5: GitHub sync through one GitHub App (CE-U1, `docs/runbooks/github-app.md`). All optional: with
   * any of the six app values unset, GitHub is off (`available: false`) and nothing calls GitHub.
   */
  github: z.object({
    /** Kill switch: false turns GitHub sync off without removing the app's keys. */
    GITHUB_SYNC_ENABLED: z.stringbool().default(true),
    GITHUB_APP_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().regex(/^\d+$/).optional(),
    ),
    /** The app's URL name (`github.com/apps/<slug>`). */
    GITHUB_APP_SLUG: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .regex(/^[a-z0-9-]+$/)
        .optional(),
    ),
    GITHUB_APP_CLIENT_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    GITHUB_APP_CLIENT_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(1).optional(),
    ),
    /** The app's private key (.pem) on one line, newlines written as `\n`. */
    GITHUB_APP_PRIVATE_KEY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .transform((value) => value.replace(/\\n/g, '\n'))
        .pipe(z.string().includes('PRIVATE KEY'))
        .optional(),
    ),
    GITHUB_APP_WEBHOOK_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(16, 'must be at least 16 characters').optional(),
    ),
  }),
  /**
   * EXTERNAL-BACKEND-PLAN EB2.5: owners' own Supabase projects, through one Supabase OAuth app. Optional: with either
   * value unset nobody can connect and nothing calls Supabase.
   */
  supabase: z.object({
    /** Kill switch: false stops every call to Supabase; live sites keep working (they talk to it directly). */
    SUPABASE_BACKEND_ENABLED: z.stringbool().default(true),
    SUPABASE_OAUTH_CLIENT_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.uuid('must be the OAuth app’s client id').optional(),
    ),
    SUPABASE_OAUTH_CLIENT_SECRET: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(8).optional(),
    ),
    /** EB6.3: where Supabase reaches this api for sign-in emails, when `API_URL` isn't a public https address. */
    SUPABASE_EMAILS_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.url({ protocol: /^https$/ }).optional(),
    ),
  }),
  observability: z.object({
    SENTRY_DSN: z.url().optional(),
    /** B14.2.3: bearer token guarding `/metrics`; unset leaves it open (fine locally, not in production). */
    METRICS_TOKEN: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().min(16).optional(),
    ),
    /** B14.2.3: port the worker serves `/metrics` on; unset or 0 turns it off. */
    WORKER_METRICS_PORT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(0).max(65_535).optional(),
    ),
  }),
} as const;

export type EnvGroupName = keyof typeof envGroups;

/**
 * OPEN-SOURCE-PLAN OS1.3.8: keys an edition adds to the core's groups (the hosted product's Paddle, sign-up guard,
 * reminder email, OrngBot and scam-check keys, `cloud/config/cloud-env.ts`), by declaration merging:
 * `declare module '…/config/env.schema' { interface EnvGroupExtensions { billing: { PADDLE_API_KEY?: string } } }`.
 * The core never reads them, so a public build has none.
 */
// oxlint-disable-next-line typescript/no-empty-object-type -- filled in by declaration merging
export interface EnvGroupExtensions {}

type ExtensionOf<G extends EnvGroupName> = G extends keyof EnvGroupExtensions
  ? EnvGroupExtensions[G]
  : unknown;
export type EnvGroup<G extends EnvGroupName> = z.infer<(typeof envGroups)[G]> & ExtensionOf<G>;

interface GroupExtension {
  schema: z.ZodObject;
  /** Checks across the merged group (core keys and the extension's); each returns its problem, or null. */
  checks: ((group: Record<string, unknown>) => string | null)[];
}

const extensions = new Map<EnvGroupName, GroupExtension[]>();

/** Adds an edition's keys to a core group (registered when the edition's module loads, before any process reads
 * its config). */
export function extendEnvGroup<G extends EnvGroupName, S extends z.ZodRawShape>(
  group: G,
  shape: S,
  checks: ((
    group: z.infer<(typeof envGroups)[G]> & z.infer<z.ZodObject<S>>,
  ) => string | null)[] = [],
): void {
  const list = extensions.get(group) ?? [];
  list.push({
    schema: z.object(shape),
    checks: checks as GroupExtension['checks'],
  });
  extensions.set(group, list);
}

export class ConfigValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('\n'));
    this.name = 'ConfigValidationError';
  }
}

/** `.env` files leave unset values as empty strings; treat those as missing. */
function withoutEmptyValues(env: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
}

export function parseEnvGroup<G extends EnvGroupName>(
  env: Record<string, unknown>,
  group: G,
): EnvGroup<G> {
  const values = withoutEmptyValues(env);
  const problems: string[] = [];
  const result = envGroups[group].safeParse(values);
  if (!result.success) {
    problems.push(z.prettifyError(result.error));
  }
  const merged: Record<string, unknown> = result.success ? { ...result.data } : {};
  for (const extension of extensions.get(group) ?? []) {
    const parsed = extension.schema.safeParse(values);
    if (parsed.success) {
      Object.assign(merged, parsed.data);
    } else {
      problems.push(z.prettifyError(parsed.error));
    }
  }
  if (problems.length === 0) {
    for (const extension of extensions.get(group) ?? []) {
      for (const check of extension.checks) {
        const problem = check(merged);
        if (problem) problems.push(`✖ ${problem}`);
      }
    }
  }
  if (problems.length > 0) {
    throw new ConfigValidationError([`[${group}]\n${problems.join('\n')}`]);
  }
  return merged as EnvGroup<G>;
}

/** Validates several groups at once and reports every problem, not just the first. */
export function assertEnvGroups(
  env: Record<string, unknown>,
  groups: readonly EnvGroupName[],
): void {
  const problems = groups.flatMap((group) => {
    try {
      parseEnvGroup(env, group);
      return [];
    } catch (error) {
      return error instanceof ConfigValidationError ? error.problems : [String(error)];
    }
  });
  if (problems.length > 0) {
    throw new ConfigValidationError(problems);
  }
}
