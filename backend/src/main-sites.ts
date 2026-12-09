import 'reflect-metadata';
import { startSites } from './bootstrap/sites';
import { SELF_HOSTED } from './edition/self-hosted';
import { SitesRootModule } from './sites-root.module';

/** The sites process of a self-hosted install: the core alone (OPEN-SOURCE-PLAN OS1.3.6; hosted:
 * `cloud/main-sites.ts`). */
startSites((withAppApi) => SitesRootModule.register(SELF_HOSTED, { withAppApi }));
