import { expect, it } from 'vitest';
import { projectIntent } from '@repo/shared/app';
import { verificationKey } from './runtime-state';

it('binds behavior evidence to both the code and the requirement revision', () => {
  const requirement = projectIntent('Build an app with live chat').requirements[0]!;
  const key = verificationKey('version-a', requirement);
  expect(verificationKey('version-a', { ...requirement })).toBe(key);
  expect(verificationKey('version-b', requirement)).not.toBe(key);
  expect(
    verificationKey('version-a', { ...requirement, description: 'An expanded chat workflow' }),
  ).not.toBe(key);
  expect(verificationKey('version-a', { ...requirement, capabilities: ['interactive'] })).not.toBe(
    key,
  );
});
