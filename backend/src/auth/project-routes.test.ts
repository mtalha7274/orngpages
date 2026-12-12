import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ProjectAccessGuard } from './project-access.guard';

const SRC = join(__dirname, '..');

/** Routes with `:projectId` that don't take the signed-in person's project: each with why. */
const NOT_A_PERSONS_PROJECT: Record<string, string> = {
  // Visitors' form posts from other sites (the forms API), checked against the project's allowed origins.
  'POST forms/:projectId': 'visitors',
  // The self-hosted terminal's page, opened with the short-lived ticket the guarded POST makes.
  'GET projects/:projectId/terminal/open': 'ticket',
  // Stripe's webhook for a project's card payments, checked by its signature.
  'POST _api/v1/store/stripe/:projectId': 'stripe',
  // A deleted project, which only its owner may restore: the service matches the owner itself.
  'POST projects/:projectId/restore': 'owner',
  // The self-hosted terminal's socket, opened with the short-lived ticket the guarded routes make.
  'ALL projects/:projectId/terminal/tty,tty/*path': 'ticket',
};

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

const join2 = (base: string, path: string) =>
  [base, path].filter((part) => part && part !== '/').join('/');

/**
 * TEAMS-PLAN TM1.7 (§9 S1): every route on a project is behind `ProjectAccessGuard`, and the right each one needs is
 * in the snapshot, so a change to who may do what shows up in review. A route without `@NeedsRight` is the owner's.
 */
describe('project routes', async () => {
  const routes: Record<string, string> = {};
  const unguarded: string[] = [];
  const excepted = new Set<string>();
  const files = controllerFiles(SRC);
  const modules = (await Promise.all(files.map((file) => import(file)))) as Record<
    string,
    unknown
  >[];
  for (const [index, module] of modules.entries()) {
    const file = files[index]!;
    for (const value of Object.values(module)) {
      if (typeof value !== 'function') continue;
      const base = Reflect.getMetadata(PATH_METADATA, value) as string | string[] | undefined;
      if (base === undefined) continue;
      const classGuards = (Reflect.getMetadata(GUARDS_METADATA, value) ?? []) as unknown[];
      const classRight = Reflect.getMetadata('projectRight', value) as string | undefined;
      const proto = (value as { prototype: Record<string, unknown> }).prototype;
      for (const key of Object.getOwnPropertyNames(proto)) {
        const handler = proto[key];
        if (typeof handler !== 'function' || key === 'constructor') continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (path === undefined || method === undefined) continue;
        for (const prefix of Array.isArray(base) ? base : [base]) {
          const full = join2(prefix, path);
          if (!full.includes(':projectId')) continue;
          const name = `${RequestMethod[method]} ${full}`;
          if (NOT_A_PERSONS_PROJECT[name]) {
            excepted.add(name);
            continue;
          }
          const guards = [
            ...classGuards,
            ...((Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as unknown[]),
          ];
          if (!guards.includes(ProjectAccessGuard)) {
            unguarded.push(`${name} (${relative(SRC, file)})`);
            continue;
          }
          routes[name] =
            (Reflect.getMetadata('projectRight', handler) as string | undefined) ??
            classRight ??
            'owner';
        }
      }
    }
  }

  it('puts every project route behind ProjectAccessGuard', () => {
    expect(unguarded).toEqual([]);
  });

  it('lists only routes that still exist as exceptions', () => {
    expect(Object.keys(NOT_A_PERSONS_PROJECT).filter((name) => !excepted.has(name))).toEqual([]);
  });

  it('asks each route for the right in the snapshot', () => {
    const sorted = Object.fromEntries(
      Object.entries(routes).toSorted(([a], [b]) => a.localeCompare(b)),
    );
    expect(sorted).toMatchSnapshot();
  });
});
