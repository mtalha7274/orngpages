import { randomBytes } from 'node:crypto';
import { AppAuthSchema, type AppUser } from '@repo/shared/app';
import { uuidv7 } from 'uuidv7';
import { REVIEW_MEMBER_EMAIL } from '../agent/runner/site-review';
import type { AppDbService } from './app-db.service';
import { tokenHash } from './runtime/runtime-auth.service';
import { statePut } from './runtime/runtime-state';
import { demoMember } from './seed/demo-member';

/** The role a new member gets (`app/auth.json`), so checks see the screens most visitors see. */
export function memberRoleOf(authJson: string | null | undefined): string {
  try {
    return AppAuthSchema.parse(JSON.parse(authJson ?? '{"version":1}')).defaultRole;
  } catch {
    return 'member';
  }
}

/** A signed-in browser session on the preview, for code's own checks (the visual review, the interaction probe). */
export interface PreviewSession {
  member: AppUser;
  /** The demo member (the seed's `$me`) when the preview has one; else a temporary member removed on close. */
  demo: boolean;
  /** The session cookie a Playwright context sets on `origin`. */
  cookie: {
    name: string;
    value: string;
    url: string;
    httpOnly: true;
    secure: boolean;
    sameSite: 'Lax';
  };
  /** Ends the session; a temporary member goes with the records it wrote. Never throws. */
  close(): Promise<void>;
}

/**
 * BQ6.1 / J5: signs a check in on the preview at `origin`, as the demo member when there is one (its sample likes,
 * matches and messages are what the owner first sees), else as a temporary member. Ten minutes at most.
 */
export async function openPreviewSession(
  db: AppDbService,
  siteProjectId: string,
  origin: string,
  role: string,
  onCleanupError: (error: unknown) => void = () => undefined,
): Promise<PreviewSession> {
  // SHARED-DATA-PLAN SD4: a project using another's data previews with its home's preview accounts and records.
  const projectId = await db.dataProjectId(siteProjectId);
  const demo = await db.withAppScope(projectId, 'preview', (scope) => demoMember(scope));
  const id = demo?.id ?? uuidv7();
  // A plausible member, shown in the app's header: "review-01a14cc1-…" read as a leaked id (BQ9 benchmark). One fixed
  // address; a project's runs never overlap, and it's removed after.
  const member: AppUser = { id, email: demo?.email ?? REVIEW_MEMBER_EMAIL, role };
  const key = demo?.userKey ?? tokenHash(member.email);
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 10 * 60_000);
  await db.withAppScope(projectId, 'preview', async (scope) => {
    if (!demo) {
      await statePut(scope, 'user', key, member, expires);
    }
    await statePut(
      scope,
      'session',
      tokenHash(token),
      { userKey: key, host: new URL(origin).host },
      expires,
    );
  });
  const secure = origin.startsWith('https:');
  return {
    member,
    demo: Boolean(demo),
    cookie: {
      name: secure ? '__Host-orng-app' : 'orng-app',
      value: token,
      url: origin,
      httpOnly: true,
      secure,
      sameSite: 'Lax',
    },
    close: () =>
      db
        .withAppScope(projectId, 'preview', async (scope) => {
          if (demo) {
            // The demo member stays (the owner's preview signs in as it); only this check's session goes.
            await scope.manager.query(
              `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env='preview' AND kind='session' AND key=$2`,
              [projectId, tokenHash(token)],
            );
            return;
          }
          await scope.manager.query(
            `DELETE FROM app_records WHERE "projectId"=$1 AND env='preview' AND "createdBy"=$2::uuid`,
            [projectId, id],
          );
          await scope.manager.query(
            `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env='preview' AND ((kind='user' AND key=$2) OR (kind='session' AND value->>'userKey'=$2))`,
            [projectId, key],
          );
        })
        .catch(onCleanupError),
  };
}
