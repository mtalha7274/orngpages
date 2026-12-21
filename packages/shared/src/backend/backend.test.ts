import { describe, expect, it } from 'vitest';
import {
  BANNED_CODE,
  BANNED_PATHS,
  bannedCode,
  bannedPaths,
  importRefusal,
  pathRefusal,
} from '../app';
import { isCodeFilePath } from '../code';
import {
  BACKEND_CONFIG_PATH,
  backendConfigFile,
  backendModeOf,
  backendOf,
  functionOfPath,
  holdsSupabaseSecret,
  supabaseOrigin,
} from '.';

const ref = 'abcdefghijklmnopqrst';
const key = `sb_publishable_${'0a'.repeat(8)}`;
const { btoa } = globalThis as unknown as { btoa: (text: string) => string };
const jwt = (payload: object) =>
  `${btoa('{"alg":"HS256","typ":"JWT"}')}.${btoa(JSON.stringify(payload)).replaceAll('=', '')}.${'s'.repeat(43)}`;

describe('a project on Supabase (EB3.1)', () => {
  it('is one only with a marker file that says so, down to the key', () => {
    const file = backendConfigFile(ref, key);
    expect(backendOf(new Map([[BACKEND_CONFIG_PATH, file]]))).toMatchObject({ ref });
    expect(backendModeOf(new Map())).toBe('built-in');
    for (const bad of ['', '{', file.replace(ref, `${ref}.evil.example/`), file.replace(key, 'x')])
      expect(backendOf(new Map([[BACKEND_CONFIG_PATH, bad]]))).toBeNull();
    expect(() => backendConfigFile(ref, `sb_secret_${'a'.repeat(20)}`)).toThrow();
    expect(() => supabaseOrigin('evil.example/#')).toThrow();
  });

  it('changes nothing for a project on the built-in backend', () => {
    expect(bannedCode()).toBe(BANNED_CODE);
    expect(bannedPaths()).toBe(BANNED_PATHS);
    expect(importRefusal('@supabase/supabase-js')).toContain('already has a database');
    expect(pathRefusal('supabase/functions/hello/index.ts')).toContain('no server code');
    expect(pathRefusal(BACKEND_CONFIG_PATH)).not.toBeNull();
  });

  it('lets site code import the Supabase client and nothing else new', () => {
    expect(importRefusal('@supabase/supabase-js', 'supabase')).toBeNull();
    expect(importRefusal('react', 'supabase')).toBeNull();
    for (const refused of ['@supabase/ssr', 'npm:zod', 'stripe', 'openai', 'axios', 'lodash'])
      expect([refused, importRefusal(refused, 'supabase')]).toEqual([refused, expect.any(String)]);
    expect(importRefusal('stripe', 'supabase')).toContain('functions.invoke');
  });

  it('opens functions to write, and keeps what the platform writes', () => {
    const allowed = [
      'supabase/functions/send-reminder/index.ts',
      'supabase/functions/send-reminder/lib/dates.ts',
      'supabase/functions/_shared/cors.ts',
      'src/pages/Bookings.tsx',
      'src/lib/format.ts',
    ];
    const refused = [
      'supabase/migrations/20261221120000_bookings.sql',
      'supabase/config.toml',
      'supabase/seed.sql',
      'supabase/functions/index.ts',
      'supabase/functions/Bad_Name/index.ts',
      'supabase/functions/../../src/x.ts',
      'src/lib/supabase.ts',
      'src/lib/database.types.ts',
      BACKEND_CONFIG_PATH,
      'src/pages/api/hello.ts',
      '.env',
    ];
    for (const path of allowed) expect([path, pathRefusal(path, 'supabase')]).toEqual([path, null]);
    for (const path of refused)
      expect([path, pathRefusal(path, 'supabase')]).toEqual([path, expect.any(String)]);
    for (const path of allowed) expect(isCodeFilePath(path)).toBe(true);
    expect(isCodeFilePath('supabase/functions/../../src/x.ts')).toBe(false);
    expect(functionOfPath(allowed[1]!)).toBe('send-reminder');
  });

  it('points at Supabase, never at the built-in database, in its messages', () => {
    const texts = [...bannedCode('supabase'), ...bannedPaths('supabase')].map((r) => r.message);
    expect(texts.filter((text) => /schema\.json \(coll|useQuery/.test(text))).toEqual([]);
  });

  it('knows Supabase’s all-access keys, wherever the word falls', () => {
    expect(holdsSupabaseSecret(`const k = 'sb_secret_${'a1'.repeat(10)}'`)).toBe(true);
    for (const iss of ['a', 'ab', 'abc'])
      expect(holdsSupabaseSecret(jwt({ iss, ref, role: 'service_role' }))).toBe(true);
    expect(holdsSupabaseSecret(jwt({ iss: 'supabase', ref, role: 'anon' }))).toBe(false);
    expect(holdsSupabaseSecret(key)).toBe(false);
  });
});
