import { backendConfigFile, BACKEND_CONFIG_PATH } from '@repo/shared/backend';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from '../build/site-build.service';
import { syncScaffold } from '../scaffold';
import { APP_PACKS } from './app-packs';
import { renderPack } from './index';
import { SUPABASE_AUTH_PATH, signInOnSupabase } from './supabase-sign-in';

/** EXTERNAL-BACKEND-PLAN EB9.4: an app look on a project whose people are in its owner's Supabase. */
describe('app packs on Supabase', () => {
  it.each(APP_PACKS.map((pack) => [pack.name, pack] as const))(
    '%s signs in there, and builds',
    async (_name, pack) => {
      const files = renderPack(pack, { type: 'Bookings', photos: [] });
      signInOnSupabase(files);
      expect(files.has(SUPABASE_AUTH_PATH)).toBe(true);
      const kitAuth = [...files].filter(([, source]) =>
        /\{[^}]*\buseAuth\b[^}]*\} from '@orngpages\/site-kit'/.test(source),
      );
      expect(kitAuth.map(([path]) => path)).toEqual([]);
      files.set(
        BACKEND_CONFIG_PATH,
        backendConfigFile('abcdefghijklmnopqrst', `sb_publishable_${'0a'.repeat(8)}`),
      );
      files.set(
        'site.json',
        JSON.stringify({
          name: 'Slotly',
          pages: [
            {
              path: '/',
              file: 'src/pages/Home.tsx',
              title: 'Home',
              description: 'Home',
              render: 'app',
            },
          ],
        }),
      );
      files.set(
        'src/Layout.tsx',
        `import type { ReactNode } from 'react';\nexport default function Layout({ children }: { children: ReactNode }) {\n  return <>{children}</>;\n}\n`,
      );
      files.set(
        'src/pages/Home.tsx',
        `import AppShell from '../components/app/AppShell';\nimport SignInCard from '../components/app/SignInCard';\nimport { useAuth } from '../components/app/use-auth';\nexport default function Home() {\n  const { user, loading } = useAuth();\n  return <AppShell>{loading ? null : user ? <p>{user.id}</p> : <SignInCard />}</AppShell>;\n}\n`,
      );
      syncScaffold(files);
      const build = await new SiteBuildService().build(files, { mode: 'static', year: 2026 });
      expect(build.diagnostics).toEqual([]);
      expect(build.ok).toBe(true);
    },
    60_000,
  );
});
