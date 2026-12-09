import { describe, expect, it } from 'vitest';
import {
  CreateProjectTransferSchema,
  ProjectSettingsSchema,
  RenameProjectRequestSchema,
} from './settings';
import { SignupRequestSchema } from '../auth';

describe('project settings contracts', () => {
  it('trims project names and enforces their bounds', () => {
    expect(RenameProjectRequestSchema.parse({ name: '  Portal  ' })).toEqual({ name: 'Portal' });
    expect(RenameProjectRequestSchema.safeParse({ name: '  ' }).success).toBe(false);
    expect(RenameProjectRequestSchema.safeParse({ name: 'x'.repeat(81) }).success).toBe(false);
  });
  it('normalizes the invitation address and rejects invalid addresses', () => {
    expect(CreateProjectTransferSchema.parse({ email: ' Client@Example.com ' })).toEqual({
      email: 'client@example.com',
    });
    expect(CreateProjectTransferSchema.safeParse({ email: 'not-email' }).success).toBe(false);
  });
  it('strips secrets from owner settings responses', () => {
    expect(
      ProjectSettingsSchema.parse({
        owner: { name: null, email: 'owner@example.com', passwordHash: 'private' },
        transfer: null,
        tokenHash: 'private',
      }),
    ).toEqual({ owner: { name: null, email: 'owner@example.com' }, transfer: null });
  });
  it('only accepts transfer destinations after signup', () => {
    const signup = { email: 'client@example.com', password: 'correcthorsebattery' };
    expect(
      SignupRequestSchema.safeParse({ ...signup, next: `/transfers/${'a'.repeat(43)}` }).success,
    ).toBe(true);
    expect(
      SignupRequestSchema.safeParse({ ...signup, next: 'https://external.example' }).success,
    ).toBe(false);
    expect(SignupRequestSchema.safeParse({ ...signup, next: '//external.example' }).success).toBe(
      false,
    );
  });
});
