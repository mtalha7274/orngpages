import { expect, it } from 'vitest';
import { AppAuthSchema } from '@repo/shared/app';
import { withUmbrellaCovered } from '../feature-intent.service';
import {
  journeyProblems,
  looksLikeSelector,
  routeOf,
  verificationRoles,
} from './verify-project.tool';

it('tests independent app roles without allowing an owner or undeclared role', () => {
  const auth = AppAuthSchema.parse({
    version: 1,
    roles: ['customer', 'staff'],
    defaultRole: 'customer',
  });
  expect(verificationRoles(auth)).toEqual(['customer', 'customer', 'customer']);
  expect(verificationRoles(auth, ['staff', 'customer', 'customer'])).toEqual([
    'staff',
    'customer',
    'customer',
  ]);
  expect(() => verificationRoles(auth, ['owner', 'customer', 'customer'])).toThrow('declared');
  expect(() => verificationRoles(auth, ['administrator', 'customer', 'customer'])).toThrow(
    'declared',
  );
});

it('runs a journey whatever its coverage, and only stops one that cannot run', () => {
  // One actor, no reload, no records check: it still runs (2026-10-16: coverage rules blocked every test).
  expect(
    journeyProblems([
      { actor: 0, op: 'goto', value: '/profile' },
      { actor: 0, op: 'fill', target: 'First name', value: 'Ava' },
      { actor: 0, op: 'click', target: 'Save profile' },
      { actor: 0, op: 'text', value: 'Profile saved' },
    ]),
  ).toEqual([]);
  const gaps = journeyProblems([
    { actor: 0, op: 'goto' },
    { actor: 0, op: 'click' },
    { actor: 0, op: 'records', target: 'profiles' },
  ]).join('\n');
  expect(gaps).toMatch(/step 1 \(goto\): give the page/);
  expect(gaps).toMatch(/step 2 \(click\): give a target/);
  expect(gaps).toMatch(/step 3 \(records\): .*expected count/);
  expect(
    journeyProblems([
      { actor: 0, op: 'goto', target: '/' },
      { actor: 0, op: 'reload' },
    ]),
  ).toEqual(['add a check, e.g. {"op":"text","value":"Profile saved"}']);
});

it('opens pages however the route is written', () => {
  expect(routeOf({ value: '/discover' })).toBe('/discover');
  expect(routeOf({ target: 'profile' })).toBe('/profile');
  expect(routeOf({ target: 'http://abc.preview.localhost:3010/chat/1?x=1' })).toBe('/chat/1?x=1');
  expect(routeOf({ target: '//evil.test/x' })).toBeNull();
  expect(routeOf({})).toBeNull();
});

it('treats selectors as selectors and anything else as a visible name', () => {
  for (const selector of [
    '#p-name',
    'input[type=file]',
    'button',
    '.cta',
    'text=Save',
    'form > button',
  ])
    expect(looksLikeSelector(selector)).toBe(true);
  for (const name of ['Save profile', 'First name', 'Like', 'Send'])
    expect(looksLikeSelector(name)).toBe(false);
});

const result = (id: string, status: 'verified' | 'incomplete') => ({
  id,
  status,
  codeVersionId: 'v1',
  evidence: status === 'verified' ? ['text: ok'] : [],
});

it('passes the catch-all requirement once the specific ones that cover it pass', () => {
  const requirements = [
    { id: 'requested-behavior', capabilities: ['accounts', 'realtime'] },
    { id: 'req-2', capabilities: ['accounts'] },
    { id: 'req-3', capabilities: ['realtime'] },
  ] as never[];
  expect(
    withUmbrellaCovered(requirements, [
      result('requested-behavior', 'incomplete'),
      result('req-2', 'verified'),
      result('req-3', 'verified'),
    ])[0]?.status,
  ).toBe('verified');
  expect(
    withUmbrellaCovered(requirements, [
      result('requested-behavior', 'incomplete'),
      result('req-2', 'verified'),
      result('req-3', 'incomplete'),
    ])[0]?.status,
  ).toBe('incomplete');
});
