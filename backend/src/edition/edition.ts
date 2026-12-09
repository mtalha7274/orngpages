import type { DynamicModule, ModuleMetadata } from '@nestjs/common';

type Imports = NonNullable<ModuleMetadata['imports']>;

/**
 * OPEN-SOURCE-PLAN OS1.3: what makes an install self-hosted or our hosted product. The core (everything outside
 * `src/cloud/`) never imports hosted code; each process's root module takes an `Edition` instead:
 *
 * - `ports`: a global module providing every port (`edition/ports.ts`), so core code injects `Credits` and never
 *   `CreditsService`. Self-hosted gets the defaults in `edition/self-hosted.ts`.
 * - `api`, `worker`, `sites`: the hosted-only feature modules (billing, OrngBot, safety…) each process adds.
 */
export interface Edition {
  name: 'self-hosted' | 'cloud';
  ports: DynamicModule;
  api: Imports;
  worker: Imports;
  sites: Imports;
}
