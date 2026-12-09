import 'reflect-metadata';
import { startWorker } from './bootstrap/worker';
import { SELF_HOSTED } from './edition/self-hosted';
import { WorkerRootModule } from './worker-root.module';

/** The worker of a self-hosted install: the core alone (OPEN-SOURCE-PLAN OS1.3.6; hosted: `cloud/main-worker.ts`). */
startWorker(WorkerRootModule.register(SELF_HOSTED));
