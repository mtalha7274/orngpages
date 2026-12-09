import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

/** argon2id, m=19 MiB, t=2, p=1 (B3.1.1). */
const ARGON2_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

@Injectable()
export class PasswordService {
  async hash(password: string): Promise<string> {
    return hash(password, ARGON2_OPTIONS);
  }

  async verify(passwordHash: string, password: string): Promise<boolean> {
    return verify(passwordHash, password);
  }

  /** True when `passwordHash` wasn't hashed with the current parameters — the caller should rehash on login. */
  needsRehash(passwordHash: string): boolean {
    const params = new URLSearchParams(passwordHash.split('$')[3]?.replaceAll(',', '&'));
    return (
      Number(params.get('m')) !== ARGON2_OPTIONS.memoryCost ||
      Number(params.get('t')) !== ARGON2_OPTIONS.timeCost ||
      Number(params.get('p')) !== ARGON2_OPTIONS.parallelism
    );
  }
}
