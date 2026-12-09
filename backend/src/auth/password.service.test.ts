import { describe, expect, it } from 'vitest';
import { PasswordService } from './password.service';

describe('PasswordService', () => {
  const passwords = new PasswordService();

  it('hashes and verifies a password', async () => {
    const hash = await passwords.hash('correcthorsebattery');
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await passwords.verify(hash, 'correcthorsebattery')).toBe(true);
    expect(await passwords.verify(hash, 'wrong-password')).toBe(false);
  });

  it('does not need a rehash for a hash made with the current parameters', async () => {
    const hash = await passwords.hash('correcthorsebattery');
    expect(passwords.needsRehash(hash)).toBe(false);
  });

  it('flags a hash made with different parameters for rehash', () => {
    const oldHash = '$argon2id$v=19$m=4096,t=3,p=1$c29tZXNhbHQ$aGFzaA';
    expect(passwords.needsRehash(oldHash)).toBe(true);
  });
});
