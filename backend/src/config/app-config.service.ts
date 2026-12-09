import { type EnvGroup, type EnvGroupName, parseEnvGroup } from './env.schema';

/**
 * AI-SETTINGS-PLAN AM1: values our team set in the admin, laid over the env file's (`AiSettingsService`). Process-wide,
 * not per instance: a process can hold more than one `AppConfigService` (each `AppConfigModule.forRoot`), and all of
 * them must see a change. The env keeps every value as the default; a value here wins until it is reset.
 */
const overlays = new Map<EnvGroupName, Record<string, string>>();
let overlayVersion = 0;

/**
 * OPEN-SOURCE-PLAN OS2.2: keys a self-hosted owner saved on the Keys page (`InstallKeysService`), used only where the
 * env leaves the key unset or empty: the env wins. Process-wide like the overlays.
 */
let fallbacks: Record<string, string> = {};

/** Typed, lazily validated access to environment groups. */
export class AppConfigService {
  private readonly cache = new Map<EnvGroupName, { version: number; value: unknown }>();

  constructor(private readonly env: Record<string, unknown>) {}

  get<G extends EnvGroupName>(group: G): EnvGroup<G> {
    const cached = this.cache.get(group);
    if (cached && cached.version === overlayVersion) {
      return cached.value as EnvGroup<G>;
    }
    const value = parseEnvGroup(this.merged(group), group);
    this.cache.set(group, { version: overlayVersion, value });
    return value;
  }

  /** The env file's own value, before any admin value: what Reset goes back to. */
  envValue(key: string): string | undefined {
    const value = this.env[key];
    if (value === undefined || value === null) return undefined;
    // Env values are strings, numbers and booleans once parsed; anything else as JSON, never "[object Object]".
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return JSON.stringify(value);
  }

  /** AM1: the admin's values for a group, replacing the last set, for every instance in this process. */
  setOverlay(group: EnvGroupName, values: Record<string, string>): void {
    overlays.set(group, { ...values });
    overlayVersion += 1;
  }

  /** OS2.2: the Keys page's values, replacing the last set, for every instance in this process. */
  setFallbacks(values: Record<string, string>): void {
    fallbacks = { ...values };
    overlayVersion += 1;
  }

  /** AM1: parses the group with these values laid over the env, without keeping it; throws what's wrong. */
  check<G extends EnvGroupName>(group: G, values: Record<string, string>): EnvGroup<G> {
    return parseEnvGroup({ ...this.env, ...values }, group);
  }

  private merged(group: EnvGroupName): Record<string, unknown> {
    const overlay = overlays.get(group);
    let env = this.env;
    for (const [key, value] of Object.entries(fallbacks)) {
      if (this.env[key] === undefined || this.env[key] === '') {
        if (env === this.env) env = { ...this.env };
        env[key] = value;
      }
    }
    return overlay ? { ...env, ...overlay } : env;
  }
}
