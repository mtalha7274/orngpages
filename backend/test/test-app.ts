import { applyMcpBodyParser } from '../src/mcp/mcp-body';
import { applyAssetUploadParser } from '../src/assets/upload-body';
import { applyPackagePartParser } from '../src/project-packages/package-body';
import { API_PREFIX, API_PREFIX_EXCLUDE } from '../src/common/api-prefix';
import { ConsoleLogger } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AgentWorkerModule } from '../src/agent/agent-worker.module';
import { ApiModule } from '../src/api.module';
import { AppConfigService } from '../src/config/app-config.service';
import { ModelFactory } from '../src/ai/model.factory';
import { LLM_PROVIDER } from '../src/ai/types';
import { applyHttpHardening } from '../src/common/http-hardening';
import { MAIL_TRANSPORT } from '../src/mail/mail.tokens';
import { StorageService } from '../src/storage/storage.service';
import { DNS_RESOLVER } from '../src/domains/dns-resolver';
import { testEdition } from './edition';
import { FakeDnsResolver } from './fakes/fake-dns-resolver';
import { FakeLlmProvider } from './fakes/fake-llm-provider';
import { FakeModelFactory } from './fakes/fake-model-factory';
import { InMemoryMailTransport } from './fakes/in-memory-mail-transport';
import { InMemoryStorageService } from './fakes/in-memory-storage';

export interface TestApp {
  app: NestExpressApplication;
  mail: InMemoryMailTransport;
  storage: InMemoryStorageService;
  llm: FakeLlmProvider;
  /** Scripted AI SDK models for agent runs (AGENT-PLAN A10.1). */
  models: FakeModelFactory;
  dns: FakeDnsResolver;
  close: () => Promise<void>;
}

/**
 * `process.env` with `pinned` laid over it, read live like the real one. `AppConfigService` keeps a reference to
 * `process.env` and parses a group again whenever the admin's settings change (any app in the process can do that), so
 * a value set in `process.env` only while one app boots is gone, or another app's, by the time that app reads it. And
 * `ConfigModule.forRoot` puts a deleted key back from `.env.dev` while the app is built (O39).
 */
function pinnedEnv(pinned: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const has = (key: string | symbol): key is string =>
    typeof key === 'string' && Object.hasOwn(pinned, key);
  return new Proxy(process.env, {
    get: (target, key) => (has(key) ? pinned[key] : Reflect.get(target, key)),
    has: (target, key) => has(key) || Reflect.has(target, key),
    ownKeys: (target) => [...new Set([...Reflect.ownKeys(target), ...Object.keys(pinned)])],
    getOwnPropertyDescriptor: (target, key) =>
      has(key)
        ? { value: pinned[key], writable: true, enumerable: true, configurable: true }
        : Reflect.getOwnPropertyDescriptor(target, key),
  });
}

/**
 * Boots the api (the hosted product where this checkout has it, else the core alone: `test/edition.ts`) for integration
 * tests with real Postgres/Redis (from `test/integration/setup.ts`) but fake mail, storage and LLM calls (B1.8.3). Mirrors `main.ts`'s bootstrap (global prefix, cookie-parser,
 * hardening) — skipping any of that here would make auth (which needs `req.cookies`) silently behave
 * differently under test than in production. DNS is faked too, and payments where the hosted product is;
 * `overrides` swaps any other provider (token → value) for one test file, and `env` pins config values for this app
 * alone.
 */
export async function createTestApp(
  options: {
    overrides?: ReadonlyArray<[token: unknown, value: unknown]>;
    /** Real Grok models instead of the scripted fakes (the real-model eval run, B9.8.2). */
    realModels?: boolean;
    /** Extra modules to run in-process, like a worker consumer a test needs (MCP-SERVER-PLAN MC8's screenshots). */
    imports?: unknown[];
    /** OPEN-SOURCE-PLAN OS1.3: the core alone (`SELF_HOSTED`), as a self-hosted install runs, even where the hosted
     * product is here. */
    edition?: 'cloud' | 'self-hosted';
    /** Env values this app's config always sees, whatever `process.env` or the env files say (a flag on or off for
     * one app, like `MCP_SERVER_ENABLED`). Setting `process.env` around `createTestApp` doesn't do that (O39). */
    env?: Readonly<Record<string, string>>;
  } = {},
): Promise<TestApp> {
  const mail = new InMemoryMailTransport();
  const storage = new InMemoryStorageService();
  const llm = new FakeLlmProvider();
  const models = new FakeModelFactory();
  const dns = new FakeDnsResolver();

  const { edition, hosted } = await testEdition(options.edition);

  // The agent worker runs in-process so a submitted message is actually executed end to end.
  let builder = Test.createTestingModule({
    imports: [
      ApiModule.register(edition),
      AgentWorkerModule,
      ...((hosted?.apiImports ?? []) as never[]),
      ...((options.imports ?? []) as never[]),
    ],
  })
    .overrideProvider(MAIL_TRANSPORT)
    .useValue(mail)
    .overrideProvider(StorageService)
    .useValue(storage);
  if (!options.realModels) {
    builder = builder
      .overrideProvider(LLM_PROVIDER)
      .useValue(llm)
      .overrideProvider(ModelFactory)
      .useValue(models);
  }
  builder = builder.overrideProvider(DNS_RESOLVER).useValue(dns);
  if (options.env) {
    builder = builder
      .overrideProvider(AppConfigService)
      .useValue(new AppConfigService(pinnedEnv(options.env)));
  }
  for (const [token, value] of [...(hosted?.overrides() ?? []), ...(options.overrides ?? [])]) {
    builder = builder.overrideProvider(token as never).useValue(value);
  }
  const moduleRef = await builder.compile();

  // As `main.ts`: webhooks (Paddle, our Stripe App) check their signature against the raw body.
  const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  if (options.realModels) {
    // The real-model eval needs the run's own log lines (lanes, steps, tool errors) to explain a failure; the
    // testing module's default logger prints errors only.
    app.useLogger(new ConsoleLogger());
  }
  app.setGlobalPrefix(API_PREFIX, { exclude: API_PREFIX_EXCLUDE });
  applyHttpHardening(app);
  // As `main.ts`: the MCP endpoint's 1 MB body parser.
  applyMcpBodyParser(app);
  applyAssetUploadParser(app);
  applyPackagePartParser(app);
  app.use(cookieParser());
  await app.init();

  return { app, mail, storage, llm, models, dns, close: () => app.close() };
}
