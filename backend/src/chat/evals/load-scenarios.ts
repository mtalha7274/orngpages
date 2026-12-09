import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ScenarioSchema, type Scenario } from './scenario.schema';

const SCENARIOS_DIR = join(__dirname, 'scenarios');

/** Loads and validates every scenario under `evals/scenarios/*.json` (B9.8.1, B9.8.3). */
export function loadScenarios(): Scenario[] {
  return readdirSync(SCENARIOS_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) =>
      ScenarioSchema.parse(JSON.parse(readFileSync(join(SCENARIOS_DIR, file), 'utf8'))),
    );
}
