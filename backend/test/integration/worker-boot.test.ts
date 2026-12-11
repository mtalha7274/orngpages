import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { WorkerRootModule } from '../../src/worker-root.module';
import { LLM_PROVIDER } from '../../src/ai/types';
import { ModelFactory } from '../../src/ai/model.factory';
import { MAIL_TRANSPORT } from '../../src/mail/mail.tokens';
import { StorageService } from '../../src/storage/storage.service';
import { testEdition } from '../edition';
import { FakeLlmProvider } from '../fakes/fake-llm-provider';
import { FakeModelFactory } from '../fakes/fake-model-factory';
import { InMemoryMailTransport } from '../fakes/in-memory-mail-transport';
import { InMemoryStorageService } from '../fakes/in-memory-storage';

/**
 * The worker's whole module tree resolves (2026-12-11: a consumer module injected a queue it never registered; the
 * api's tests passed, the worker failed to start in production and no background job ran). The api's test app runs
 * only the agent's consumers, so this compiles the worker as `main-worker.ts` does, on each edition this checkout has.
 */
describe('worker boot', () => {
  for (const choice of ['cloud', 'self-hosted'] as const) {
    it(`resolves every provider (${choice})`, async () => {
      const { edition, hosted } = await testEdition(choice);
      let builder = Test.createTestingModule({ imports: [WorkerRootModule.register(edition)] })
        .overrideProvider(MAIL_TRANSPORT)
        .useValue(new InMemoryMailTransport())
        .overrideProvider(StorageService)
        .useValue(new InMemoryStorageService())
        .overrideProvider(LLM_PROVIDER)
        .useValue(new FakeLlmProvider())
        .overrideProvider(ModelFactory)
        .useValue(new FakeModelFactory());
      for (const [token, value] of hosted?.overrides() ?? []) {
        builder = builder.overrideProvider(token as never).useValue(value);
      }
      const moduleRef = await builder.compile();
      expect(moduleRef.get(WorkerRootModule)).toBeInstanceOf(WorkerRootModule);
      await moduleRef.close();
    });
  }
});
