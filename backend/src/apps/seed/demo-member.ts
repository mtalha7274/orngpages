import type { AppUser } from '@repo/shared/app';
import type { AppScope } from '../app-db.service';
import { stateDelete, stateGet, statePut } from '../runtime/runtime-state';

/**
 * BUILDER-ENHANCEMENTS J5: the preview's demo member, the `$me` of the app's sample data. The builder's preview opens
 * signed in as this account, so sample people who like you, a match and a short chat are there on the first frame.
 * Kept in the PREVIEW's runtime state only: a live site never has one (every function refuses another env).
 */
export interface DemoMember {
  /** The `user` state key (`tokenHash(email)`), as every preview account has. */
  userKey: string;
  id: string;
  email: string;
  name: string;
}

const KIND = 'demo';
const KEY = 'member';

function previewOnly(scope: AppScope): void {
  if (scope.env !== 'preview') {
    throw new Error('The demo member exists only in the preview');
  }
}

/** The demo member's email: a plausible address on the reserved example domain, from their first name. */
export function demoEmail(name: string): string {
  const local =
    name
      .normalize('NFKD')
      .replaceAll(/[^A-Za-z0-9]+/g, '.')
      .replaceAll(/^\.+|\.+$/g, '')
      .toLowerCase()
      .slice(0, 30) || 'sam';
  return `${local}@example.com`;
}

export async function demoMember(scope: AppScope): Promise<DemoMember | null> {
  if (scope.env !== 'preview') {
    return null;
  }
  return stateGet<DemoMember>(scope, KIND, KEY);
}

/** Creates or updates the demo member's account (the role the app gives new members) and its marker. */
export async function putDemoMember(
  scope: AppScope,
  member: DemoMember,
  role: string,
): Promise<void> {
  previewOnly(scope);
  const user: AppUser = { id: member.id, email: member.email, role };
  await statePut(scope, 'user', member.userKey, user);
  await statePut(scope, KIND, KEY, member);
}

/** The seed is gone: the preview no longer signs in as the demo member (its account stays, like any test account). */
export async function dropDemoMember(scope: AppScope): Promise<void> {
  previewOnly(scope);
  await stateDelete(scope, KIND, KEY);
}
