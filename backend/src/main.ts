import 'reflect-metadata';
import { ApiModule } from './api.module';
import { startApi } from './bootstrap/api';
import { SELF_HOSTED } from './edition/self-hosted';

/** The api process of a self-hosted install: the core alone (OPEN-SOURCE-PLAN OS1.3.6; hosted: `cloud/main.ts`). */
startApi(ApiModule.register(SELF_HOSTED));
