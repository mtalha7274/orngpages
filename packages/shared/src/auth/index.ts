import { z } from 'zod';
import { AccountFeatureSchema } from './features';

export * from './features';

/**
 * ORNGBOT-AUTH-PLAN BS0.1: the product an account belongs to. OrngPages and OrngBot accounts are separate, even for
 * the same email: each has its own password, Google sign-in, sessions and Account page.
 */
export const AccountProductSchema = z.enum(['pages', 'bot']);
export type AccountProduct = z.infer<typeof AccountProductSchema>;

export const SessionUserSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  name: z.string().nullable(),
  emailVerifiedAt: z.iso.datetime({ offset: true }).nullable(),
  /** CLONE-IMPORT-PLAN AF1.3: the account features this owner can use (`ACCOUNT_FEATURES`). */
  features: z.array(AccountFeatureSchema),
  /**
   * MCP-FIRST-PLAN MF1.5: whether this owner has the builder's AI chat (on for everyone, or kept for this account).
   * Missing means on (older sessions).
   */
  builderChat: z.boolean().optional(),
  /** ANALYTICS-SEO-PLAN AS8.5: false for an account that signs in with Google only. */
  hasPassword: z.boolean().optional(),
  /** OPEN-SOURCE-PLAN OS5: this install has the Terminal (self-hosted), so new projects can start in it. */
  terminal: z.boolean().optional(),
});

export type SessionUser = z.infer<typeof SessionUserSchema>;

/** Returned by signup, login and refresh. The refresh token travels only as an httpOnly cookie. */
export const AuthSessionSchema = z.object({
  accessToken: z.string().min(1),
  user: SessionUserSchema,
  /** ADMIN-PLAN A4: set while our team is signed in as this owner ("Open as user"). */
  impersonation: z
    .object({ reason: z.string(), expiresAt: z.iso.datetime({ offset: true }) })
    .nullable()
    .optional(),
});

export type AuthSession = z.infer<typeof AuthSessionSchema>;

/** ADMIN-PLAN A4.1: the one-time token in an "Open as user" link, exchanged for an owner session. */
export const ImpersonateRequestSchema = z.object({ token: z.string().min(20).max(200) });
export type ImpersonateRequest = z.infer<typeof ImpersonateRequestSchema>;

/** Gmail ignores dots and anything after `+` in the local part, and googlemail.com is the same mailbox. */
const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/**
 * SIGNUP-ABUSE-PLAN S4.1: one form per real inbox, for uniqueness and free-credit checks. Lowercased; Gmail
 * addresses also lose dots and `+tags`. Other providers keep their local part: their rules differ, and guessing
 * wrong would merge two different people.
 */
export function normalizeEmail(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf('@');
  if (at <= 0) {
    return lower;
  }
  const domain = lower.slice(at + 1);
  if (!GMAIL_DOMAINS.has(domain)) {
    return lower;
  }
  const local = lower.slice(0, at).split('+')[0]!.replaceAll('.', '');
  return `${local}@gmail.com`;
}

/** The part after the last `@`, lowercased. */
export function emailDomain(email: string): string {
  return email
    .slice(email.lastIndexOf('@') + 1)
    .trim()
    .toLowerCase();
}

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Enter a valid email address' }).max(254));

export const PasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`);

export const PENDING_PROMPT_MAX_LENGTH = 2000;

/** EXPERIENCE-PLAN U1.4: the landing page's description, kept on the account until the email is verified. */
const PendingPromptSchema = z
  .string()
  .trim()
  .max(PENDING_PROMPT_MAX_LENGTH)
  .optional()
  .transform((prompt) => prompt || undefined);

const TRANSFER_RETURN_PATH = /^\/transfers\/[A-Za-z0-9_-]{43}$/;
/** ORNGBOT-AUTH-PLAN BS2.6: OrngBot's own pages a new or signed-out account may land on (relative paths only). */
const BOT_RETURN_PATH =
  /^\/(?:bots(?:\/[A-Za-z0-9-]{1,64}(?:\/[a-z-]{1,32})?)?|billing|plans|credits|developers|account|connect\/[A-Za-z0-9_-]{32})?$/;

/** Where a sign-up or sign-in on this product may send the account afterwards. */
export function isReturnPathFor(product: AccountProduct, path: string): boolean {
  if (path.length > 200) return false;
  if (TRANSFER_RETURN_PATH.test(path)) return true;
  return product === 'bot' && BOT_RETURN_PATH.test(path);
}

/** Where OrngPages' sign-up may send the new account after email verification: a project transfer. */
export function isSignupReturnPath(path: string): boolean {
  return isReturnPathFor('pages', path);
}
/** Either product's return path; the api checks it again against the request's product. */
export const SignupReturnPathSchema = z
  .string()
  .refine(
    (path) => isReturnPathFor('pages', path) || isReturnPathFor('bot', path),
    'Invalid return path',
  );

const sourceTag = z.string().trim().min(1).max(100);

/**
 * Where a new account's visitor came from: the address's UTM tags and the referring site's domain. The page holds it in
 * memory and sends it with the sign-up (the form, or "Continue with Google"), so the browser stores nothing; the api
 * hands it to the sign-up hook (`SignupChecks.afterSignup`), which a self-hosted install ignores. A malformed one is
 * dropped, never a refused sign-up.
 */
export const SignupSourceSchema = z
  .object({
    utm_source: sourceTag,
    utm_medium: sourceTag,
    utm_campaign: sourceTag,
    referrer_domain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9.-]{1,253}$/),
  })
  .partial()
  .strict();
export type SignupSource = z.infer<typeof SignupSourceSchema>;

/** A sign-up's source as the api reads it: empty or malformed is none. */
export function parseSignupSource(value: unknown): SignupSource | undefined {
  const parsed = SignupSourceSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const source = Object.fromEntries(
    Object.entries(parsed.data).filter(([, tag]) => tag !== undefined),
  ) as SignupSource;
  return Object.keys(source).length > 0 ? source : undefined;
}

export const SignupRequestSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  name: z
    .string()
    .trim()
    .max(80, 'Use at most 80 characters')
    .optional()
    .transform((name) => name || undefined),
  prompt: PendingPromptSchema,
  next: SignupReturnPathSchema.optional(),
  /** SIGNUP-ABUSE-PLAN S5: the Turnstile widget's token. Required when the server has a Turnstile secret. */
  turnstileToken: z.string().max(4096).optional(),
  /** OPEN-SOURCE-PLAN OS2.4: a fresh self-hosted install's setup code, when it has one. */
  setupCode: z.string().trim().max(64).optional(),
  /** Where the visitor came from (`SignupSourceSchema`); a malformed one is dropped. */
  source: z.unknown().optional().transform(parseSignupSource),
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

/** S5: Turnstile `action` the signup widget is rendered with; the server checks it. */
export const SIGNUP_TURNSTILE_ACTION = 'signup';

/** Signup doesn't sign in: the account works once the email is verified. */
export const SignupResponseSchema = z.object({ email: z.email() });
export type SignupResponse = z.infer<typeof SignupResponseSchema>;

/** The verification link signs the owner in, on whichever device opened it, and hands back the landing
 * page's description saved at signup so the first build can start there. */
export const VerifyEmailResponseSchema = AuthSessionSchema.extend({
  pendingPrompt: z.string().nullable(),
  next: z.string().nullable().optional(),
});
export type VerifyEmailResponse = z.infer<typeof VerifyEmailResponseSchema>;

export const ResendVerificationRequestSchema = z.object({
  email: EmailSchema,
  prompt: PendingPromptSchema,
  next: SignupReturnPathSchema.optional(),
});
export type ResendVerificationRequest = z.infer<typeof ResendVerificationRequestSchema>;

export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1, 'Enter your password'),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const ForgotPasswordRequestSchema = z.object({ email: EmailSchema });
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequestSchema>;

export const ResetPasswordRequestSchema = z.object({
  token: z.string().min(1),
  password: PasswordSchema,
});
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequestSchema>;

export const VerifyEmailRequestSchema = z.object({ token: z.string().min(1) });
export type VerifyEmailRequest = z.infer<typeof VerifyEmailRequestSchema>;

/** `PATCH /me` (B3.4.1): name only, email change is out of scope for V1. */
export const UpdateProfileRequestSchema = z.object({
  name: z.string().trim().max(80, 'Use at most 80 characters').nullable(),
});
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password'),
  newPassword: PasswordSchema,
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const DeleteAccountRequestSchema = z.object({
  password: z.string().min(1, 'Enter your password'),
  confirm: z.literal('DELETE'),
});
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

/** ANALYTICS-SEO-PLAN AS8.5: an account without a password confirms with a fresh Google sign-in instead. */
export const DeleteAccountWithGoogleRequestSchema = z.object({
  confirm: z.literal('DELETE'),
  googleReauth: z.literal(true),
});
/** What `DELETE /me` accepts: the password, or a Google re-sign-in for an account without one. */
export const DeleteAccountBodySchema = z
  .object({
    confirm: z.literal('DELETE'),
    password: z.string().min(1).optional(),
    googleReauth: z.literal(true).optional(),
  })
  .refine((body) => Boolean(body.password) !== Boolean(body.googleReauth), {
    message: 'Enter your password',
  });
export type DeleteAccountBody = z.infer<typeof DeleteAccountBodySchema>;

/** AS8.5: `GET /me/sign-in-methods`. */
export interface SignInMethods {
  password: boolean;
  google: { email: string } | null;
}

/** AS8.3: why "Continue with Google" didn't sign in (`/login?google=<code>`). */
export const GOOGLE_SIGN_IN_ERRORS = {
  cancelled: 'Google sign-in was cancelled.',
  expired: 'That took too long. Try Continue with Google again.',
  unverified: 'Google hasn’t confirmed that email address yet, so we can’t use it to sign you in.',
  suspended: 'This account is suspended. Contact support if you think this is a mistake.',
  disposable: 'Please use a permanent email address.',
  rate_limited: 'Too many sign-ups from this network today. Please try again tomorrow.',
  linked_elsewhere: 'That Google account is already linked to another account.',
  failed: 'Google sign-in didn’t work. Try again, or use your email and password.',
  // OPEN-SOURCE-PLAN OS1.1.
  signup_closed: 'Sign-up is closed: this install already has its owner. Log in with that account.',
  // OS2.4: Google can't carry a fresh install's setup code.
  setup_code:
    'Create the owner account with your email, a password and the setup code first. Google sign-in works after that.',
} as const;
export type GoogleSignInError = keyof typeof GOOGLE_SIGN_IN_ERRORS;

/** Error codes the auth endpoints return in the error envelope (B3.2). */
export const AUTH_ERROR_CODES = {
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_INVALID: 'TOKEN_INVALID',
  RATE_LIMITED: 'RATE_LIMITED',
  INCORRECT_PASSWORD: 'INCORRECT_PASSWORD',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  // SIGNUP-ABUSE-PLAN
  EMAIL_DISPOSABLE: 'EMAIL_DISPOSABLE',
  EMAIL_DOMAIN_INVALID: 'EMAIL_DOMAIN_INVALID',
  SIGNUP_RATE_LIMITED: 'SIGNUP_RATE_LIMITED',
  CAPTCHA_FAILED: 'CAPTCHA_FAILED',
  // OPEN-SOURCE-PLAN OS1.1: a single-owner install already has its owner.
  SIGNUP_CLOSED: 'SIGNUP_CLOSED',
  // OS2.4: the owner's sign-up on a fresh install gave no setup code, or the wrong one.
  SETUP_CODE_INVALID: 'SETUP_CODE_INVALID',
} as const;

/** SIGNUP-ABUSE-PLAN S8: why a signup (or its welcome credits) was refused. */
export const SIGNUP_BLOCK_REASONS = [
  'captcha',
  'ip_rate_limit',
  'disposable',
  'no_mx',
  'welcome_withheld',
] as const;
export type SignupBlockReason = (typeof SIGNUP_BLOCK_REASONS)[number];

/**
 * MCP-FIRST-PLAN MF2.2 and MF9.2: `GET /api/v1/platform/status`, public. Whether the builder's AI chat is on site-wide,
 * so pages for visitors who aren't signed in (the landing page) can show the matching copy and links.
 */
export const PublicPlatformStatusSchema = z.object({
  builderChat: z.boolean(),
  /** Connecting your own AI (MCP) is on for everyone. Absent from older answers. */
  mcp: z.boolean().default(false),
  /** OPEN-SOURCE-PLAN OS1.1: a self-hosted install for one owner (no billing, no credits, the owner is the admin). */
  singleOwner: z.boolean().default(false),
  /** False once a single-owner install has its owner: the sign-up page says so instead of showing the form. */
  signupOpen: z.boolean().default(true),
  /** OPEN-SOURCE-PLAN OS2.2.3: a single-owner install's Google sign-in keys are set (env or Keys page). Absent on the
   * hosted product, where the dashboard's `VITE_GOOGLE_SIGN_IN` decides. */
  googleSignIn: z.boolean().optional(),
  /** OS2.4: the owner's sign-up needs the install's setup code (true only while a single-owner install has no owner
   * and a code is set). */
  setupCode: z.boolean().optional(),
  /**
   * EXTERNAL-BACKEND-PLAN EB0.25: our own database, sign-in and files are on for everyone (the `builtInBackend`
   * feature). Off, the hosted pricing pages offer the owner's Supabase instead. Absent from older answers.
   */
  builtInBackend: z.boolean().default(true),
});
export type PublicPlatformStatus = z.infer<typeof PublicPlatformStatusSchema>;
