import { FindOperator, type Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RefreshTokenEntity } from '../database/entities';
import { TokenService } from './token.service';

/** In-memory stand-in for a TypeORM `Repository<RefreshTokenEntity>` — enough for `TokenService.rotate()`. */
class FakeRefreshTokenRepo {
  private readonly rows = new Map<string, RefreshTokenEntity>();

  create(partial: Partial<RefreshTokenEntity>): RefreshTokenEntity {
    return {
      id: uuidv7(),
      createdAt: new Date(),
      revokedAt: null,
      replacedById: null,
      userAgent: null,
      ip: null,
      ...partial,
    } as RefreshTokenEntity;
  }

  async save(entity: RefreshTokenEntity): Promise<RefreshTokenEntity> {
    this.rows.set(entity.id, entity);
    return entity;
  }

  async findOne({ where }: { where: Record<string, unknown> }): Promise<RefreshTokenEntity | null> {
    for (const row of this.rows.values()) {
      if (Object.entries(where).every(([key, value]) => this.matches(row, key, value))) {
        return row;
      }
    }
    return null;
  }

  async update(
    criteria: string | Record<string, unknown>,
    partial: Partial<RefreshTokenEntity>,
  ): Promise<void> {
    const criteriaObject = typeof criteria === 'string' ? { id: criteria } : criteria;
    for (const row of this.rows.values()) {
      if (Object.entries(criteriaObject).every(([key, value]) => this.matches(row, key, value))) {
        Object.assign(row, partial);
      }
    }
  }

  private matches(row: RefreshTokenEntity, key: string, value: unknown): boolean {
    const actual = (row as unknown as Record<string, unknown>)[key];
    if (value instanceof FindOperator) {
      return value.type === 'isNull' ? actual === null : true;
    }
    return actual === value;
  }
}

describe('TokenService.rotate', () => {
  let tokens: TokenService;
  let repo: FakeRefreshTokenRepo;

  beforeEach(() => {
    tokens = new TokenService(
      { sign: vi.fn<() => string>(), verify: vi.fn<() => unknown>() } as never,
      {
        get: (group: string) =>
          group === 'auth'
            ? {
                JWT_ACCESS_SECRET: 'x'.repeat(32),
                JWT_ACCESS_TTL: '15m',
                REFRESH_TOKEN_TTL_DAYS: 30,
                COOKIE_SECURE: false,
              }
            : {},
      } as never,
    );
    repo = new FakeRefreshTokenRepo();
  });

  async function seedFamily() {
    const first = tokens.issueNewFamily();
    const row = repo.create({
      userId: 'user-1',
      familyId: first.familyId,
      tokenHash: first.tokenHash,
      expiresAt: first.expiresAt,
    });
    await repo.save(row);
    return { raw: first.raw, familyId: first.familyId };
  }

  it('rotates a valid token into a new successor', async () => {
    const { raw } = await seedFamily();
    const result = await tokens.rotate(raw, repo as unknown as Repository<RefreshTokenEntity>, {
      userAgent: null,
      ip: null,
    });
    expect(result).not.toBeNull();
    expect(result!.userId).toBe('user-1');
    expect(result!.token.raw).not.toBe(raw);
  });

  it('rejects an unknown token', async () => {
    const result = await tokens.rotate(
      'not-a-real-token',
      repo as unknown as Repository<RefreshTokenEntity>,
      {
        userAgent: null,
        ip: null,
      },
    );
    expect(result).toBeNull();
  });

  it('allows the same token to rotate again within the grace window (concurrent tabs)', async () => {
    const { raw } = await seedFamily();
    const meta = { userAgent: null, ip: null };
    const first = await tokens.rotate(raw, repo as unknown as Repository<RefreshTokenEntity>, meta);
    const second = await tokens.rotate(
      raw,
      repo as unknown as Repository<RefreshTokenEntity>,
      meta,
    );
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(second!.token.raw).not.toBe(first!.token.raw);
  });

  it('detects reuse outside the grace window and revokes the whole family', async () => {
    const { raw } = await seedFamily();
    const meta = { userAgent: null, ip: null };
    const rotated = await tokens.rotate(
      raw,
      repo as unknown as Repository<RefreshTokenEntity>,
      meta,
    );
    expect(rotated).not.toBeNull();

    // Simulate the grace window having elapsed by backdating every revocation timestamp so far.
    const rows = (repo as unknown as { rows: Map<string, RefreshTokenEntity> })['rows'];
    for (const row of rows.values()) {
      if (row.revokedAt) {
        row.revokedAt = new Date(Date.now() - 20_000);
      }
    }

    const reused = await tokens.rotate(
      raw,
      repo as unknown as Repository<RefreshTokenEntity>,
      meta,
    );
    expect(reused).toBeNull();

    // The successor issued by the legitimate rotation must also be dead now.
    const successorReuse = await tokens.rotate(
      rotated!.token.raw,
      repo as unknown as Repository<RefreshTokenEntity>,
      meta,
    );
    expect(successorReuse).toBeNull();
  });
});
