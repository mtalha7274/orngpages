import type {
  ApiKeyScope,
  AssistantLeadField,
  AssistantLauncherIcon,
  AssistantLauncherShape,
  AssistantLeadForm,
  AssistantLink,
  AssistantPageRule,
  AssistantProactive,
  AssistantWebhookEvent,
  AssistantOutcome,
  AssistantSchedule,
  AssistantSourceKind,
  AssistantSourceStatus,
} from '@repo/shared/assistant';
import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { AppendOnlyEntity, BaseEntity } from '../base.entity';
import { microsColumn } from '../micros-column';
import { UserEntity } from './user.entity';

/**
 * ORNGBOT-PLAN §6: one of an account's chat assistants. Several per account, as many as the plan allows
 * (ORNGBOT-APP-PLAN BA15.1); a bot can move to another account (BA16). `publicId` is what the popup's script tag names, never the row id. Platforms (OrngPages
 * among them) reach it through the public API with a key (ORNGBOT-APP-PLAN section 5).
 */
@Entity('assistant_bots')
@Index('IDX_assistant_bots_user', ['userId', 'createdAt'])
export class AssistantBotEntity extends BaseEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column({ type: 'text', unique: true })
  publicId!: string;

  /** The business the bot speaks for, in the popup's copy. */
  @Column('text')
  businessName!: string;

  @Column('text')
  name!: string;

  @Column('text')
  greeting!: string;

  /** The popup's color; null uses OrngBot's own colors (ORNGBOT-APP-PLAN BA14). */
  @Column({ type: 'text', nullable: true })
  accentColor!: string | null;

  @Column({ type: 'text', default: 'right' })
  position!: 'right' | 'left';

  /** ORNGBOT-ONBOARDING-PLAN BO0.8: the popup button's icon; `auto`: the mark or a chat bubble; `logo`: the logo. */
  @Column({ type: 'text', default: 'auto' })
  launcherIcon!: AssistantLauncherIcon;

  /** The popup's top bar colour; null: white, as before it. */
  @Column({ type: 'text', nullable: true })
  headerColor!: string | null;

  /** The popup button's shape: a circle, or a square with round corners. */
  @Column({ type: 'text', default: 'circle' })
  launcherShape!: AssistantLauncherShape;

  /** Hosts the popup may run on outside OrngPages (`widget.orng.site` answers only these origins). */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  allowedDomains!: string[];

  /** OB0.4: what answers may cost a day before the popup takes messages only. */
  @Column(microsColumn())
  dailyCapMicros!: number;

  /** Not used in v1: leads go to the account's email, like a site's contact form. Kept for a later "send leads
   * to" setting. */
  @Column({ type: 'citext', nullable: true })
  leadEmail!: string | null;

  /** The Postgres text search configuration for this bot's memory (`english`, `spanish`, … or `simple`). A
   * `regconfig` column in Postgres (the migration), which TypeORM reads and writes as text. */
  @Column({ type: 'text', default: 'english' })
  language!: string;

  @Column({ type: 'timestamptz', nullable: true })
  pausedAt!: Date | null;

  /** The owner's logo for the popup's header (`assistantLogoKey`), bumped on every upload; null: none. */
  @Column({ type: 'int', nullable: true })
  logoVersion!: number | null;

  /** ORNGBOT-PARTNER-PLAN PK1.3: the partner key that created it, counted against that key's `botCap`. ORNGBOT-PRICING-PLAN
   * BP0.1: such a bot is the partner's to run for the owner: hidden from the OrngBot app, outside the owner's OrngBot
   * plan, reached only by that partner key, and paid as the key's `billing` says. */
  @Column({ type: 'uuid', nullable: true })
  partnerKeyId!: string | null;

  /** BP0.8: set while the bot is over its account's plan (after a downgrade or a plan ending); it takes messages. */
  @Column({ type: 'timestamptz', nullable: true })
  planPausedAt!: Date | null;

  /** BP5: "Powered by OrngBot" switched off by the owner; honoured only on plans that allow it (Growth and up). */
  @Column({ type: 'boolean', default: false })
  hideBadge!: boolean;

  /** ORNGBOT-APP-PLAN BA22: the model it answers with: `default` or an OpenRouter id from `ASSISTANT_MODEL_IDS`. A
   * string, not `AssistantModel`: an id dropped from the list stays stored and answers with the default
   * (`assistant/answer/models.ts`, `assistantModelOf` for what the API shows). */
  @Column({ type: 'text', default: 'default' })
  model!: string;

  /** SECURITY-FIXES-PLAN SF8.3: answers a verified visitor's network may get a minute and a day (the owner's choice). */
  @Column({ type: 'int', default: 15 })
  verifiedPerMinute!: number;

  @Column({ type: 'int', default: 500 })
  verifiedPerDay!: number;

  /** SF9.3: the owner's privacy page, linked under the popup's message form; null: none. */
  @Column({ type: 'text', nullable: true })
  privacyUrl!: string | null;

  /** ORNGBOT-FEATURES-PLAN BF4: the owner's instructions; null: none. */
  @Column({ type: 'text', nullable: true })
  instructions!: string | null;

  /** BF5: questions a visitor can tap under the greeting. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  starters!: string[];

  /** BF6: links to the pages an answer came from. */
  @Column({ type: 'boolean', default: true })
  showSources!: boolean;

  /** BF8: the lead form; null: name, email and message (`DEFAULT_LEAD_FORM`). */
  @Column({ type: 'jsonb', nullable: true })
  leadForm!: AssistantLeadForm | null;

  /** BF8.4: the form inside the chat when a visitor wants a quote or to hire the business. */
  @Column({ type: 'boolean', default: true })
  askForDetails!: boolean;

  /** BF9: the owner's booking page and its button's words; null: none, and "Book a time". */
  @Column({ type: 'text', nullable: true })
  bookingUrl!: string | null;

  @Column({ type: 'text', nullable: true })
  bookingLabel!: string | null;

  /** BF10: the teaser bubble; null: the defaults (`DEFAULT_PROACTIVE`). */
  @Column({ type: 'jsonb', nullable: true })
  proactive!: AssistantProactive | null;

  /** BF10.4: per-page greeting, teaser and starters. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  pageRules!: AssistantPageRule[];
}

/** One source of a bot's memory. Its text lives in `assistant_passages`; an uploaded file's original in R2. */
@Entity('assistant_sources')
@Index('IDX_assistant_sources_bot', ['botId', 'createdAt'])
@Index('IDX_assistant_sources_due', ['nextSyncAt'], { where: '"nextSyncAt" IS NOT NULL' })
@Index('UQ_assistant_sources_external', ['botId', 'externalId'], {
  unique: true,
  where: '"externalId" IS NOT NULL',
})
export class AssistantSourceEntity extends BaseEntity {
  @Column('uuid')
  botId!: string;

  /** `external` sources: the platform's own id for the page, set through the public API (BA6.3). */
  @Column({ type: 'text', nullable: true })
  externalId!: string | null;

  @ManyToOne(() => AssistantBotEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'botId' })
  bot!: AssistantBotEntity;

  @Column('text')
  kind!: AssistantSourceKind;

  @Column('text')
  title!: string;

  @Column({ type: 'text', nullable: true })
  url!: string | null;

  /** Live sources only. */
  @Column({ type: 'text', nullable: true })
  schedule!: AssistantSchedule | null;

  @Column({ type: 'text', default: 'pending' })
  status!: AssistantSourceStatus;

  /** What went wrong on the last sync, in words the owner can act on. */
  @Column({ type: 'text', nullable: true })
  error!: string | null;

  @Column({ type: 'int', default: 0 })
  pages!: number;

  @Column({ type: 'int', default: 0 })
  chars!: number;

  /** The extracted text's hash: a live source that didn't change isn't rewritten. */
  @Column({ type: 'text', nullable: true })
  contentHash!: string | null;

  /** An uploaded file's original, private in R2. */
  @Column({ type: 'text', nullable: true })
  fileKey!: string | null;

  /** A text source's own words, as the owner typed them (so it can be edited). */
  @Column({ type: 'text', nullable: true })
  body!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastSyncedAt!: Date | null;

  /** Live sources: when the sweep fetches it next. */
  @Column({ type: 'timestamptz', nullable: true })
  nextSyncAt!: Date | null;

  /** Live sources: syncs that failed in a row. */
  @Column({ type: 'int', default: 0 })
  failures!: number;
}

/** How a passage is indexed: title and heading weighted above the body, in the passage's own language. */
export const PASSAGE_SEARCH_EXPRESSION = `setweight(to_tsvector("language", coalesce("title", '') || ' ' || coalesce("heading", '')), 'A') || setweight(to_tsvector("language", "body"), 'B')`;

/**
 * A passage of a source's text (OB1): up to about 120 words with its page title and nearest heading, searched with
 * Postgres full-text search. `search` is generated by Postgres (titles and headings weighted above the body), so it
 * is never written from here. `core` passages go into every answer while they fit the budget (ORNGBOT-PLAN §3).
 */
@Entity('assistant_passages')
@Index('IDX_assistant_passages_source', ['sourceId', 'position'])
@Index('IDX_assistant_passages_bot', ['botId'])
export class AssistantPassageEntity extends AppendOnlyEntity {
  @Column('uuid')
  botId!: string;

  @ManyToOne(() => AssistantBotEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'botId' })
  bot!: AssistantBotEntity;

  @Column('uuid')
  sourceId!: string;

  @ManyToOne(() => AssistantSourceEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sourceId' })
  source!: AssistantSourceEntity;

  @Column('int')
  position!: number;

  @Column({ type: 'text', nullable: true })
  pageUrl!: string | null;

  @Column('text')
  title!: string;

  @Column({ type: 'text', default: '' })
  heading!: string;

  @Column('text')
  body!: string;

  @Column('int')
  tokens!: number;

  @Column({ type: 'boolean', default: false })
  core!: boolean;

  /** `regconfig` in Postgres, like the bot's. */
  @Column({ type: 'text', default: 'english' })
  language!: string;

  /** Generated by Postgres; queried with raw SQL (`PostgresMemory`), never selected or written here. */
  @Column({
    type: 'tsvector',
    select: false,
    insert: false,
    update: false,
    generatedType: 'STORED',
    asExpression: PASSAGE_SEARCH_EXPRESSION,
  })
  search!: string;
}

/** One visitor's chat with a bot (or the owner's test chat, `test`). Deleted after 90 days (OB0.6). */
@Entity('assistant_conversations')
@Index('IDX_assistant_conversations_bot', ['botId', 'lastMessageAt'])
export class AssistantConversationEntity extends BaseEntity {
  @Column('uuid')
  botId!: string;

  @ManyToOne(() => AssistantBotEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'botId' })
  bot!: AssistantBotEntity;

  /** The popup's random id for this browser (kept in its `localStorage`). */
  @Column('text')
  visitorId!: string;

  /** Host and path only. */
  @Column({ type: 'text', nullable: true })
  pageUrl!: string | null;

  @Column({ type: 'text', nullable: true })
  country!: string | null;

  @Column({ type: 'int', default: 0 })
  messageCount!: number;

  @Column({ type: 'int', default: 0 })
  answeredCount!: number;

  @Column(microsColumn())
  costMicros!: number;

  @Column({ type: 'uuid', nullable: true })
  leadId!: string | null;

  @Column({ type: 'boolean', default: false })
  test!: boolean;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastMessageAt!: Date;
}

@Entity('assistant_messages')
@Index('IDX_assistant_messages_conversation', ['conversationId', 'createdAt'])
export class AssistantMessageEntity extends AppendOnlyEntity {
  @Column('uuid')
  conversationId!: string;

  @ManyToOne(() => AssistantConversationEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversationId' })
  conversation!: AssistantConversationEntity;

  @Column('text')
  role!: 'visitor' | 'assistant';

  @Column('text')
  text!: string;

  /** Assistant replies only. */
  @Column({ type: 'text', nullable: true })
  outcome!: AssistantOutcome | null;

  /** Titles of the passages the reply was given. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  passages!: string[];

  /** ORNGBOT-FEATURES-PLAN BF6: the pages the reply linked to. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  links!: AssistantLink[];

  @Column(microsColumn())
  costMicros!: number;

  @Column({ type: 'int', nullable: true })
  ms!: number | null;
}

/** A visitor who left their details. A bot on a project also files it in the project's Leads (`contactId`). */
@Entity('assistant_leads')
@Index('IDX_assistant_leads_bot', ['botId', 'createdAt'])
export class AssistantLeadEntity extends AppendOnlyEntity {
  @Column('uuid')
  botId!: string;

  @ManyToOne(() => AssistantBotEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'botId' })
  bot!: AssistantBotEntity;

  @Column({ type: 'uuid', nullable: true })
  conversationId!: string | null;

  @Column('text')
  name!: string;

  /** BF8: null for a lead that left only a phone number (a CHECK needs one of the two). */
  @Column({ type: 'citext', nullable: true })
  email!: string | null;

  @Column({ type: 'text', nullable: true })
  phone!: string | null;

  /** BF8: the custom fields' answers, in the form's order. */
  @Column({ type: 'jsonb', nullable: true })
  fields!: AssistantLeadField[] | null;

  @Column({ type: 'text', default: '' })
  message!: string;

  @Column({ type: 'uuid', nullable: true })
  contactId!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  emailedAt!: Date | null;
}

/** A bot's answers and spend per UTC day: the daily cap reads it, the usage page shows it. */
@Entity('assistant_usage_daily')
export class AssistantUsageDailyEntity {
  @PrimaryColumn('uuid')
  botId!: string;

  @PrimaryColumn('date')
  day!: string;

  @Column({ type: 'int', default: 0 })
  answers!: number;

  @Column({ type: 'int', default: 0 })
  noAnswers!: number;

  /** Visitors turned to the message form by a limit (credits, the cap, rate limits). */
  @Column({ type: 'int', default: 0 })
  limited!: number;

  @Column(microsColumn())
  costMicros!: number;

  /** ORNGBOT-FEATURES-PLAN BF9.6: clicks on the booking button. */
  @Column({ type: 'int', default: 0 })
  bookingClicks!: number;
}

/**
 * ORNGBOT-FEATURES-PLAN BF11: an address a bot's leads and finished conversations are posted to, signed with its
 * secret (sealed like site secrets: `<botId>:webhook:<id>:<keyVersion>`). Stops after too many failures in a row.
 */
@Entity('assistant_webhooks')
@Index('IDX_assistant_webhooks_bot', ['botId', 'createdAt'])
export class AssistantWebhookEntity extends BaseEntity {
  @Column('uuid')
  botId!: string;

  @ManyToOne(() => AssistantBotEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'botId' })
  bot!: AssistantBotEntity;

  @Column('text')
  url!: string;

  @Column({ type: 'text', array: true })
  events!: AssistantWebhookEvent[];

  @Column('text')
  keyVersion!: string;

  @Column('bytea')
  iv!: Buffer;

  @Column('bytea')
  ciphertext!: Buffer;

  @Column('bytea')
  authTag!: Buffer;

  @Column('text')
  secretHint!: string;

  @Column({ type: 'timestamptz', nullable: true })
  disabledAt!: Date | null;

  @Column({ type: 'int', default: 0 })
  failures!: number;

  @Column({ type: 'int', nullable: true })
  lastStatus!: number | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastAt!: Date | null;
}

/** BF11.1: one attempt to deliver an event; the last 20 per webhook are kept. */
@Entity('assistant_webhook_deliveries')
@Index('IDX_assistant_webhook_deliveries_webhook', ['webhookId', 'createdAt'])
export class AssistantWebhookDeliveryEntity extends AppendOnlyEntity {
  @Column('uuid')
  webhookId!: string;

  @ManyToOne(() => AssistantWebhookEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'webhookId' })
  webhook!: AssistantWebhookEntity;

  @Column('text')
  event!: string;

  @Column({ type: 'int', nullable: true })
  status!: number | null;

  @Column('boolean')
  ok!: boolean;

  @Column({ type: 'int', nullable: true })
  ms!: number | null;

  @Column({ type: 'text', nullable: true })
  error!: string | null;
}

/**
 * ORNGBOT-APP-PLAN section 5.1 (BA6.1): a secret key a platform uses on its server. Only the SHA-256 hash of the key
 * is kept (a 32-character random key needs no slow hash); `prefix` is its first characters, to tell keys apart.
 */
@Entity('assistant_api_keys')
@Index('IDX_assistant_api_keys_user', ['userId', 'createdAt'])
export class AssistantApiKeyEntity extends BaseEntity {
  /** BA15.2: keys belong to the account and reach only bots it owns. */
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  /** The bots this key is limited to; null reaches every bot of the account. */
  @Column({ type: 'uuid', array: true, nullable: true })
  botIds!: string[] | null;

  @Column('text')
  name!: string;

  @Column('text')
  prefix!: string;

  @Column({ type: 'text', unique: true })
  hash!: string;

  @Column({ type: 'text', array: true })
  scopes!: ApiKeyScope[];

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  /** ORNGBOT-CONNECT-PLAN OC1.5: the platform that got this key through "Connect with OrngBot"; null for one made on
   * the Developers page. */
  @Column({ type: 'uuid', nullable: true })
  oauthClientId!: string | null;

  /** Not a column. ORNGBOT-PRICING-PLAN BP0.1: set on the key a partner acts with (`PartnerKeysService.keyFor`), so
   * it reaches only the bots that partner made; an owner's own keys (unset) reach only the owner's own bots. */
  partnerKeyId?: string | null;
}

/**
 * ORNGBOT-CONNECT-PLAN OC1.2: a platform registered for "Connect with OrngBot" (RFC 7591, public clients). Only what
 * the approval page shows and where the owner may be sent back.
 */
@Entity('assistant_oauth_clients')
export class AssistantOAuthClientEntity extends BaseEntity {
  /** The `client_id` platforms send (`obc_` and 32 letters and digits). */
  @Column({ type: 'text', unique: true })
  clientId!: string;

  @Column('text')
  name!: string;

  @Column({ type: 'text', array: true })
  redirectUris!: string[];

  @Column({ type: 'text', nullable: true })
  clientUri!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;
}

/**
 * ORNGBOT-APP-PLAN section 18 (BA16): an invitation to move a bot to another account, like `project_transfers`. Only the
 * token's hash is kept; one open invitation per bot (`UQ_assistant_bot_transfers_open`).
 */
@Entity('assistant_bot_transfers')
@Index('UQ_assistant_bot_transfers_open', ['botId'], { unique: true, where: '"closedAt" IS NULL' })
export class AssistantBotTransferEntity extends BaseEntity {
  @Column('uuid')
  botId!: string;

  @ManyToOne(() => AssistantBotEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'botId' })
  bot!: AssistantBotEntity;

  @Column('uuid')
  senderId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'senderId' })
  sender!: UserEntity;

  @Column('text')
  recipientEmail!: string;

  @Column({ type: 'text', unique: true })
  tokenHash!: string;

  @Column('timestamptz')
  expiresAt!: Date;

  @Column('timestamptz')
  lastAttemptAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  sentAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  acceptedBy!: string | null;
}

/**
 * ORNGBOT-PARTNER-PLAN PK1.1: a key our team makes in the admin for a partner (OrngPages first). With a grant from an
 * owner it acts as that owner on the public API (`OrngBot-Account`), within the owner's limits; `botCap` caps how many
 * bots it may create in total. Only the hash is kept, like account keys.
 */
/** ORNGBOT-PRICING-PLAN BP0.1: who pays a partner bot's answers. */
export type PartnerKeyBilling = 'partner' | 'owner_pages';

@Entity('assistant_partner_keys')
export class AssistantPartnerKeyEntity extends BaseEntity {
  /** The partner's own account, for audit and contact. */
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column('text')
  name!: string;

  @Column('text')
  prefix!: string;

  @Column({ type: 'text', unique: true })
  hash!: string;

  @Column('int')
  botCap!: number;

  /** ORNGBOT-PRICING-PLAN BP0.1: who pays its bots' answers. `owner_pages`: the owner's OrngPages credits (OrngPages'
   * own key); `partner`: the partner account's OrngBot credits. */
  @Column({ type: 'text', default: 'partner' })
  billing!: PartnerKeyBilling;

  /** The admin who made it. */
  @Column('text')
  createdBy!: string;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}

/** PK0.5: an owner let a partner act for them (turning on AI in OrngPages). One live grant per key and account. */
@Entity('assistant_partner_grants')
@Index('UQ_assistant_partner_grants_live', ['partnerKeyId', 'userId'], {
  unique: true,
  where: '"revokedAt" IS NULL',
})
@Index('IDX_assistant_partner_grants_user', ['userId'])
export class AssistantPartnerGrantEntity extends BaseEntity {
  @Column('uuid')
  partnerKeyId!: string;

  @ManyToOne(() => AssistantPartnerKeyEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'partnerKeyId' })
  partnerKey!: AssistantPartnerKeyEntity;

  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}
