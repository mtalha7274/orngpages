/**
 * EXTERNAL-BACKEND-PLAN EB9.4: an app pack's frame and sign-in card ask the kit who is signed in, which is our own
 * backend. On a project whose people are in its owner's Supabase they ask that, through this small hook of the site's
 * own, with the same answers.
 */
export const SUPABASE_AUTH_PATH = 'src/components/app/use-auth.ts';

export const SUPABASE_AUTH_HOOK = `import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface Visitor {
  id: string;
  email: string;
}

/** Who is signed in, from the app's Supabase. \`user.id\` is what the access rules compare with. */
export function useAuth() {
  const [user, setUser] = useState<Visitor | null | undefined>(undefined);
  useEffect(() => {
    const show = (person: { id: string; email?: string } | undefined) =>
      setUser((now) =>
        now && now.id === person?.id ? now : person ? { id: person.id, email: person.email ?? '' } : null,
      );
    void supabase.auth.getSession().then(({ data }) => show(data.session?.user));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => show(session?.user));
    return () => data.subscription.unsubscribe();
  }, []);
  return {
    user: user ?? null,
    loading: user === undefined,
    /** Emails a link that signs them in. */
    signIn: async (email: string): Promise<{ signedIn: boolean }> => {
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.href },
      });
      if (error) throw error;
      return { signedIn: false };
    },
    signOut: async () => {
      await supabase.auth.signOut();
    },
  };
}
`;

const KIT_AUTH = /^import \{([^}]*)\buseAuth, ([^}]*)\} from '@orngpages\/site-kit';$/m;

/** Changes a rendered app pack's files in place. */
export function signInOnSupabase(files: Map<string, string>): void {
  for (const [path, source] of files) {
    if (!path.startsWith('src/components/app/') || !KIT_AUTH.test(source)) continue;
    files.set(
      path,
      source.replace(
        KIT_AUTH,
        "import {$1$2} from '@orngpages/site-kit';\nimport { useAuth } from './use-auth';",
      ),
    );
    files.set(SUPABASE_AUTH_PATH, SUPABASE_AUTH_HOOK);
  }
}
