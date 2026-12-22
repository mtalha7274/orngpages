import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import {
  type SiteSecretAction,
  SiteSecretEntity,
  SiteSecretEventEntity,
  SITE_SECRET_NAMES,
  type SiteSecretName,
} from '../database/entities';
import { type MasterKeys, open, parseMasterKeys, seal, secretHint } from './site-secrets.crypto';

/**
 * DYNAMIC-SITES-PLAN §16, DY4.1: owners' secrets. Write-only from the outside: no route returns a value; only the
 * services that use them (Stripe calls in the api and the worker) decrypt, and every add, replace, delete and failed
 * use is recorded without the value. The `apps` process never loads the master keys (`.site-secrets.<env>`).
 */
/** A managed name (Stripe's) or an owner's own (`SECRET_NAME_RE`). */
export type SecretName = SiteSecretName | (string & {});

/** Kept by a connection (Stripe), never edited from Cloud → Secrets. */
export function isManagedSecret(name: string): name is SiteSecretName {
  return (SITE_SECRET_NAMES as readonly string[]).includes(name);
}

@Injectable()
export class SiteSecretsService {
  private readonly logger = new Logger(SiteSecretsService.name);
  private readonly master: MasterKeys | null;

  constructor(
    config: AppConfigService,
    @InjectRepository(SiteSecretEntity) private readonly secrets: Repository<SiteSecretEntity>,
    @InjectRepository(SiteSecretEventEntity)
    private readonly events: Repository<SiteSecretEventEntity>,
  ) {
    const { SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT } = config.get('secrets');
    // Malformed keys stop the process at startup rather than failing an owner's payment later.
    this.master = parseMasterKeys(SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT);
  }

  /** The server can store secrets (its master key is set). */
  get available(): boolean {
    return this.master !== null;
  }

  /** 503 when this server has no master key (before any Stripe call is made). */
  assertAvailable(): void {
    this.requireMaster();
  }

  private requireMaster(): MasterKeys {
    if (!this.master) {
      throw new ServiceUnavailableException({
        code: 'SECRETS_UNAVAILABLE',
        message: "Card payments can't be connected on this server yet.",
      });
    }
    return this.master;
  }

  async set(
    projectId: string,
    name: SecretName,
    value: string,
    actor: string,
    manager?: EntityManager,
    meta: { group?: string | null; description?: string | null } = {},
  ): Promise<string> {
    const master = this.requireMaster();
    const repo = manager?.getRepository(SiteSecretEntity) ?? this.secrets;
    const sealed = seal(master, projectId, name, value);
    // An owner's own secret can be anything (a password, a token): show only its last 4 characters, and only when
    // it's long enough that they don't give much away.
    const hint = isManagedSecret(name)
      ? secretHint(value)
      : `••••${value.length >= 12 ? value.slice(-4) : ''}`;
    const existing = await repo.findOne({ where: { projectId, name }, select: { id: true } });
    if (existing) {
      await repo.update(existing.id, { ...sealed, hint, ...meta });
    } else {
      await repo.insert(repo.create({ projectId, name, ...sealed, hint, ...meta }));
    }
    await this.record(projectId, name, existing ? 'REPLACE' : 'ADD', actor, null, manager);
    return hint;
  }

  /** The value, or null when the site has none. A value that won't decrypt is recorded and treated as missing. */
  async get(projectId: string, name: SiteSecretName): Promise<string | null> {
    const row = await this.secrets.findOne({ where: { projectId, name } });
    if (!row) {
      return null;
    }
    try {
      return open(this.requireMaster(), projectId, name, row);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      this.logger.error(`site_secret.decrypt_failed project=${projectId} name=${name}`);
      await this.failedUse(projectId, name, 'decrypt');
      return null;
    }
  }

  /**
   * EXTERNAL-BACKEND-PLAN EB4.5: the owner's own keys, to send to the backend their functions run on. Never a managed
   * one (Stripe's), never to a route or a tool. Each sending is recorded, without the value.
   */
  async forBackend(
    projectId: string,
    names: readonly string[] | null,
    target: string,
  ): Promise<{ name: string; value: string }[]> {
    const rows = await this.secrets.find({ where: { projectId } });
    const sent: { name: string; value: string }[] = [];
    for (const row of rows) {
      if (isManagedSecret(row.name) || (names && !names.includes(row.name))) continue;
      try {
        sent.push({ name: row.name, value: open(this.requireMaster(), projectId, row.name, row) });
      } catch (error) {
        if (error instanceof ServiceUnavailableException) throw error;
        this.logger.error(`site_secret.decrypt_failed project=${projectId} name=${row.name}`);
        // eslint-disable-next-line no-await-in-loop -- rare
        await this.record(projectId, row.name, 'FAILED_USE', 'system', 'decrypt');
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- 50 names at most
      await this.record(projectId, row.name, 'SEND', 'system', target);
    }
    return sent;
  }

  /** Cloud → Secrets: what's stored, by name, group and hint. Values never leave `get`. */
  async list(projectId: string): Promise<
    {
      name: string;
      hint: string;
      group: string | null;
      description: string | null;
      updatedAt: Date;
    }[]
  > {
    const rows = await this.secrets.find({
      where: { projectId },
      select: { id: true, name: true, hint: true, group: true, description: true, updatedAt: true },
      order: { name: 'ASC' },
    });
    return rows.map(({ name, hint, group, description, updatedAt }) => ({
      name,
      hint,
      group,
      description,
      updatedAt,
    }));
  }

  /** AD16: a secret's group or note changed, its value kept. False when there's no such secret. */
  async describe(
    projectId: string,
    name: string,
    meta: { group?: string; description?: string | null },
  ): Promise<boolean> {
    const result = await this.secrets.update({ projectId, name }, meta);
    return Boolean(result.affected);
  }

  async exists(projectId: string, name: string): Promise<boolean> {
    return this.secrets.exists({ where: { projectId, name } });
  }

  async count(projectId: string): Promise<number> {
    return this.secrets.count({ where: { projectId } });
  }

  async hint(projectId: string, name: SiteSecretName): Promise<string | null> {
    const row = await this.secrets.findOne({
      where: { projectId, name },
      select: { id: true, hint: true },
    });
    return row?.hint ?? null;
  }

  async delete(
    projectId: string,
    names: SecretName[],
    actor: string,
    manager?: EntityManager,
  ): Promise<void> {
    const repo = manager?.getRepository(SiteSecretEntity) ?? this.secrets;
    for (const name of names) {
      // eslint-disable-next-line no-await-in-loop -- a couple of names
      const result = await repo.delete({ projectId, name });
      if (result.affected) {
        // eslint-disable-next-line no-await-in-loop -- recorded after each delete
        await this.record(projectId, name, 'DELETE', actor, null, manager);
      }
    }
  }

  /** A stored secret that didn't work (wouldn't decrypt, or Stripe refused it). */
  async failedUse(projectId: string, name: SiteSecretName, detail: string): Promise<void> {
    await this.record(projectId, name, 'FAILED_USE', 'system', detail.slice(0, 200));
  }

  private async record(
    projectId: string,
    name: SecretName,
    action: SiteSecretAction,
    actor: string,
    detail: string | null = null,
    manager?: EntityManager,
  ): Promise<void> {
    const repo = manager?.getRepository(SiteSecretEventEntity) ?? this.events;
    await repo.insert(repo.create({ projectId, name, action, actor, detail }));
  }
}
