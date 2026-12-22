import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, type Repository } from 'typeorm';
import { ProjectBackendEntity, type ProjectEntity } from '../../database/entities';
import { SiteSecretsService } from '../../secrets/site-secrets.service';
import { describeSupabaseError, type SupabaseApi } from './supabase-api';
import { SupabaseConnectionsService } from './supabase-connections.service';

/** Names Supabase keeps for itself. */
const RESERVED_RE = /^SUPABASE_/;

/**
 * EXTERNAL-BACKEND-PLAN EB4.5: the owner's keys on their Secrets page, also sent to the Supabase project their
 * functions run on. One way: nothing reads a value back, here or there.
 */
@Injectable()
export class SupabaseSecretsService {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly secrets: SiteSecretsService,
    private readonly connections: SupabaseConnectionsService,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
  ) {}

  /**
   * Sends the keys Supabase doesn't have yet. One with the same name that's already there stays: the owner, or another
   * of their projects, put it there. `names`: only these.
   */
  async sendMissing(
    projectId: string,
    ref: string,
    api: SupabaseApi,
    names: readonly string[] | null = null,
  ): Promise<string[]> {
    const there = new Set(await api.secretNames(ref));
    const ours = (await this.secrets.list(projectId)).map((row) => row.name);
    const missing = ours.filter(
      (name) => !there.has(name) && !RESERVED_RE.test(name) && (!names || names.includes(name)),
    );
    if (missing.length > 0) {
      const values = await this.secrets.forBackend(projectId, missing, `supabase:${ref}`);
      if (values.length > 0) await api.setSecrets(ref, values);
      for (const { name } of values) there.add(name);
    }
    return [...there];
  }

  /** The owner saved a key: Supabase gets it too. `later`: it couldn't; the next deploy that needs it tries again. */
  async saved(project: Pick<ProjectEntity, 'id'>, name: string): Promise<'sent' | 'later' | null> {
    const backend = await this.usable(project.id);
    if (!backend) return null;
    if (RESERVED_RE.test(name)) return 'later';
    return this.trying('send', backend, async (api) => {
      const values = await this.secrets.forBackend(project.id, [name], `supabase:${backend.ref}`);
      if (values.length > 0) await api.setSecrets(backend.ref, values);
    });
  }

  /** The owner deleted a key. One another of their projects uses on the same Supabase project stays there. */
  async deleted(
    project: Pick<ProjectEntity, 'id'>,
    name: string,
  ): Promise<'sent' | 'later' | null> {
    const backend = await this.usable(project.id);
    if (!backend || (await this.neededByAnother(backend, name))) return null;
    return this.trying('delete', backend, (api) => api.deleteSecrets(backend.ref, [name]));
  }

  /**
   * Whether saving a new key here would replace one another project on the same Supabase project uses: the owner is
   * asked first.
   */
  async replacesAnothers(project: Pick<ProjectEntity, 'id'>, name: string): Promise<boolean> {
    const backend = await this.usable(project.id);
    return backend !== null && (await this.neededByAnother(backend, name));
  }

  private async neededByAnother(backend: ProjectBackendEntity, name: string): Promise<boolean> {
    const others = await this.backends.find({
      where: { ref: backend.ref, projectId: Not(backend.projectId) },
      select: { projectId: true },
    });
    const found = await Promise.all(others.map((row) => this.secrets.exists(row.projectId, name)));
    return found.includes(true);
  }

  private async usable(projectId: string): Promise<ProjectBackendEntity | null> {
    const backend = await this.backends.findOne({ where: { projectId, status: 'ready' } });
    return backend?.connectionId ? backend : null;
  }

  private async trying(
    what: string,
    backend: ProjectBackendEntity,
    work: (api: SupabaseApi) => Promise<void>,
  ): Promise<'sent' | 'later'> {
    try {
      await this.connections.use(backend.connectionId!, work);
      return 'sent';
    } catch (error) {
      this.logger.warn(
        `supabase.secret_${what}_failed projectId=${backend.projectId} ${describeSupabaseError(error)}`,
      );
      return 'later';
    }
  }
}
