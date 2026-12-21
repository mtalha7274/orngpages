// EXTERNAL-BACKEND-PLAN EB3.2: the Supabase client in the browser, for app pages of a site on the owner's own Supabase.
// Loaded after the app runtime (which makes the module table) and before the site's own code.
import * as Supabase from '@supabase/supabase-js';

const clients = new Map<string, Supabase.SupabaseClient>();

/**
 * One client per project and page: the builder's preview runs a new version's code in the same page, and two clients
 * sharing one saved session fight over refreshing it.
 */
function createClient(url: string, key: string, options?: object): unknown {
  if (options) return Supabase.createClient(url, key, options);
  const id = `${url} ${key}`;
  const client = clients.get(id) ?? Supabase.createClient(url, key);
  clients.set(id, client);
  return client;
}

const globals = globalThis as unknown as {
  __ORNGPAGES_VENDOR__: { modules: Record<string, unknown> };
};
// oxlint-disable-next-line no-underscore-dangle -- the global name site bundles are compiled against
globals.__ORNGPAGES_VENDOR__.modules['@supabase/supabase-js'] = { ...Supabase, createClient };
