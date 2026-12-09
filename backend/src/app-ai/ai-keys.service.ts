import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { creditsToMicros, MICROS_PER_CREDIT } from '@repo/shared/plans';
import {
  AI_KEY_PATTERN,
  type AiKeyDto,
  type CreateAiKey,
  type CreatedAiKey,
  type UpdateAiKey,
} from '@repo/shared/app';
import { type EntityManager, IsNull, Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { AppConfigService } from '../config/app-config.service';
import { AiKeyEntity } from '../database/entities';
import { AI_KEY_PREFIX_CHARS, currentMonth, hashAiKey, newAiKey } from './ai-key-format';

/** Credits from micros, rounded to 4 places for the owner's tab. */
const credits = (micros: number) => Math.round((micros / MICROS_PER_CREDIT) * 10_000) / 10_000;

/** This month's counters: a key last used in an earlier month has spent nothing yet this month. */
export function monthCounters(key: Pick<AiKeyEntity, 'spentMicros' | 'calls' | 'spentMonth'>): {
  spentMicros: number;
  calls: number;
} {
  return key.spentMonth === currentMonth()
    ? { spentMicros: Number(key.spentMicros), calls: key.calls }
    : { spentMicros: 0, calls: 0 };
}

export function aiKeyDto(key: AiKeyEntity): AiKeyDto {
  const month = monthCounters(key);
  return {
    id: key.id,
    kind: key.kind,
    name: key.name,
    prefix: key.prefix,
    monthlyCapCredits: key.monthlyCapMicros === null ? null : credits(Number(key.monthlyCapMicros)),
    spentCredits: credits(month.spentMicros),
    calls: month.calls,
    paused: key.pausedAt !== null,
    revoked: key.revokedAt !== null,
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
    createdAt: key.createdAt.toISOString(),
    createdBy: key.createdBy,
  };
}

/**
 * AI-KEYS-PLAN AK2: a project's AI keys. The site key (one per project, made on first need) is what the project's own
 * app uses through `useAI`; it is never revealed or revoked. Secret keys (`opk_…`) are for the owner's other tools:
 * shown once, kept only as a hash.
 */
@Injectable()
export class AiKeysService {
  private readonly logger = new Logger(AiKeysService.name);

  constructor(
    @InjectRepository(AiKeyEntity) private readonly keys: Repository<AiKeyEntity>,
    private readonly config: AppConfigService,
  ) {}

  /** AK2.3: the project's site key, made the first time anything needs it. */
  async siteKey(projectId: string): Promise<AiKeyEntity> {
    const existing = await this.keys.findOne({ where: { projectId, kind: 'site' } });
    if (existing) return existing;
    await this.keys
      .createQueryBuilder()
      .insert()
      // The query builder skips the entity's id hook.
      .values({ id: uuidv7(), projectId, kind: 'site', name: 'This site', createdBy: 'owner' })
      .orIgnore()
      .execute();
    return this.keys.findOneOrFail({ where: { projectId, kind: 'site' } });
  }

  /** The site key first, then live secret keys, newest first. */
  async list(projectId: string): Promise<AiKeyEntity[]> {
    const site = await this.siteKey(projectId);
    const secret = await this.keys.find({
      where: { projectId, kind: 'secret', revokedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
    return [site, ...secret];
  }

  async create(
    projectId: string,
    input: CreateAiKey,
    createdBy: 'owner' | 'agent',
  ): Promise<CreatedAiKey> {
    const limit = this.config.get('ai').AI_APP_KEYS_PER_PROJECT;
    const live = await this.keys.count({
      where: { projectId, kind: 'secret', revokedAt: IsNull() },
    });
    if (live >= limit) {
      throw new ConflictException({
        code: 'AI_KEYS_LIMIT',
        message: `A project can have ${limit} keys. Revoke one you no longer use first.`,
      });
    }
    const raw = newAiKey();
    const row = await this.keys.save(
      this.keys.create({
        projectId,
        kind: 'secret',
        name: input.name.trim(),
        prefix: raw.slice(0, AI_KEY_PREFIX_CHARS),
        hash: hashAiKey(raw),
        monthlyCapMicros:
          input.monthlyCapCredits == null ? null : String(creditsToMicros(input.monthlyCapCredits)),
        createdBy,
      }),
    );
    this.logger.log(`ai_key.created projectId=${projectId} keyId=${row.id} by=${createdBy}`);
    return { key: aiKeyDto(row), secret: raw };
  }

  async update(projectId: string, id: string, patch: UpdateAiKey): Promise<AiKeyEntity> {
    const key = await this.keys.findOne({ where: { id, projectId, revokedAt: IsNull() } });
    if (!key) throw new NotFoundException();
    if (patch.name !== undefined) {
      if (key.kind === 'site') throw new BadRequestException("The site's own key keeps its name.");
      key.name = patch.name.trim();
    }
    if (patch.monthlyCapCredits !== undefined) {
      key.monthlyCapMicros =
        patch.monthlyCapCredits === null ? null : String(creditsToMicros(patch.monthlyCapCredits));
    }
    if (patch.paused !== undefined) {
      key.pausedAt = patch.paused ? (key.pausedAt ?? new Date()) : null;
    }
    const saved = await this.keys.save(key);
    this.logger.log(`ai_key.updated projectId=${projectId} keyId=${id}`);
    return saved;
  }

  async revoke(projectId: string, id: string): Promise<void> {
    const result = await this.keys.update(
      { id, projectId, kind: 'secret', revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    if (!result.affected) throw new NotFoundException();
    this.logger.log(`ai_key.revoked projectId=${projectId} keyId=${id}`);
  }

  /** The live secret key for a raw `opk_…` value; null for anything unknown or revoked. */
  async authenticate(raw: string): Promise<AiKeyEntity | null> {
    if (!AI_KEY_PATTERN.test(raw)) return null;
    return this.keys.findOne({
      where: { hash: hashAiKey(raw), kind: 'secret', revokedAt: IsNull() },
    });
  }

  /** AK6: whether the key may make a call now (not paused, under its monthly cap). */
  static capReached(key: AiKeyEntity): boolean {
    return (
      key.monthlyCapMicros !== null &&
      monthCounters(key).spentMicros >= Number(key.monthlyCapMicros)
    );
  }

  /** AK5.1: one call's cost on the key's counters, in the charge's transaction. A new month starts them over. */
  static async count(manager: EntityManager, keyId: string, micros: number): Promise<void> {
    await manager.query(
      `UPDATE ai_keys SET
         "spentMicros" = CASE WHEN "spentMonth" = $2 THEN "spentMicros" + $3 ELSE $3 END,
         calls = CASE WHEN "spentMonth" = $2 THEN calls + 1 ELSE 1 END,
         "spentMonth" = $2, "lastUsedAt" = now()
       WHERE id = $1`,
      [keyId, currentMonth(), Math.max(0, Math.round(micros))],
    );
  }

  /**
   * AK2.5: a project moving to another account. The old owner holds the secret keys, so they stop at once; the new
   * owner starts the site key's month at zero.
   */
  static async onTransferInTx(manager: EntityManager, projectId: string): Promise<void> {
    await manager.query(
      `UPDATE ai_keys SET "revokedAt" = now() WHERE "projectId" = $1 AND kind = 'secret' AND "revokedAt" IS NULL`,
      [projectId],
    );
    await manager.query(
      `UPDATE ai_keys SET "spentMicros" = 0, calls = 0, "spentMonth" = NULL WHERE "projectId" = $1 AND kind = 'site'`,
      [projectId],
    );
  }
}
