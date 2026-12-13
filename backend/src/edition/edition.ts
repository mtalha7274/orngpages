import type { DynamicModule, ModuleMetadata } from '@nestjs/common';

type Imports = NonNullable<ModuleMetadata['imports']>;

/** Entity classes, as TypeORM takes them. */
// eslint-disable-next-line typescript/no-unsafe-function-type -- TypeORM's own type for an entity class
export type EditionEntities = readonly Function[];

/**
 * OPEN-SOURCE-PLAN OS1.3: what makes an install self-hosted or our hosted product. The core never imports hosted code
 * (it lives in its own packages); each process's root module takes an `Edition` instead:
 *
 * - `ports`: a global module providing every port (`edition/ports.ts`), so core code injects `Credits` and never
 *   `CreditsService`. Self-hosted gets the defaults in `edition/self-hosted.ts`.
 * - `api`, `worker`, `sites`: the hosted-only feature modules (billing, OrngBot, safety…) each process adds.
 * - `entities`: the edition's own tables, added to the core's in every process (`DatabaseModule.forRoot`). Their
 *   migrations live with them; the edition's data source runs both histories (`createDataSource`'s `extras`).
 */
export interface Edition {
  name: 'self-hosted' | 'cloud';
  ports: DynamicModule;
  api: Imports;
  worker: Imports;
  sites: Imports;
  entities?: EditionEntities;
}
