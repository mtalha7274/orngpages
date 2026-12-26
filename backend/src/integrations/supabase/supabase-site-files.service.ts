import { Injectable, Logger } from '@nestjs/common';
import {
  BACKEND_CONFIG_PATH,
  backendConfigFile,
  backendOf,
  SUPABASE_CLIENT_PATH,
  SUPABASE_TYPES_PATH,
} from '@repo/shared/backend';
import { MAX_FILE_BYTES } from '@repo/shared';
import { CodeStoreService, type FileEdit } from '../../code/code-store.service';
import { EMPTY_DATABASE_TYPES } from '../../code/scaffold';
import type { ProjectBackendEntity, ProjectEntity } from '../../database/entities';
import { describeSupabaseError, type SupabaseApi } from './supabase-api';

/** Types too long to keep beside the site: the client still works, without checking table names. */
const UNTYPED_DATABASE = `// This database has more tables than fit here, so its names aren't checked.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = any;
`;

/**
 * EXTERNAL-BACKEND-PLAN EB3: what a project's own files say about its Supabase: the marker that switches its rules, the
 * client (made by the scaffold from the marker) and the tables' types. Only this service writes them, as the platform.
 */
@Injectable()
export class SupabaseSiteFilesService {
  private readonly logger = new Logger('supabase');

  constructor(private readonly code: CodeStoreService) {}

  /**
   * Points the site at its backend once that is ready. True when the files say so already or now do. A site that
   * can't be saved right now is tried again at the next look.
   */
  async follow(
    project: Pick<ProjectEntity, 'id' | 'userId'>,
    backend: Pick<ProjectBackendEntity, 'ref' | 'publishableKey'>,
    api: SupabaseApi | null,
  ): Promise<boolean> {
    if (!backend.publishableKey) return false;
    const files = await this.code.readFiles(project.id);
    const now = backendOf(files);
    if (now?.ref === backend.ref && now.publishableKey === backend.publishableKey) return true;
    const edits: FileEdit[] = [
      {
        kind: 'write',
        path: BACKEND_CONFIG_PATH,
        content: backendConfigFile(backend.ref, backend.publishableKey),
      },
    ];
    // A project taken over with tables in it: the site knows them from the start. Another one's types never stay.
    if (now?.ref !== backend.ref) {
      const types = api ? await this.types(api, backend.ref) : null;
      if (types !== null || files.has(SUPABASE_TYPES_PATH)) {
        edits.push({
          kind: 'write',
          path: SUPABASE_TYPES_PATH,
          content: types ?? EMPTY_DATABASE_TYPES,
        });
      }
    }
    return this.save(project, edits, 'Connected Supabase');
  }

  /** The tables' types as Supabase writes them, or null when it doesn't answer. */
  async types(api: SupabaseApi, ref: string): Promise<string | null> {
    try {
      const types = await api.types(ref);
      return types.length > MAX_FILE_BYTES ? UNTYPED_DATABASE : types;
    } catch (error) {
      this.logger.warn(`supabase.types_failed ${describeSupabaseError(error)}`);
      return null;
    }
  }

  /**
   * After a disconnect: takes the Supabase files out of a site that never used them. One whose pages do keeps them, and
   * keeps working: the owner stopped managing Supabase from here, not using it. Functions and changes that ran stay as
   * files either way: they're the owner's work.
   */
  async forget(project: Pick<ProjectEntity, 'id' | 'userId'>): Promise<void> {
    const files = await this.code.readFiles(project.id);
    if (!files.has(BACKEND_CONFIG_PATH)) return;
    const gone = [BACKEND_CONFIG_PATH, SUPABASE_CLIENT_PATH, SUPABASE_TYPES_PATH];
    await this.save(
      project,
      gone.filter((path) => files.has(path)).map((path) => ({ kind: 'delete', path })),
      'Disconnected Supabase',
    );
  }

  /**
   * Saves platform files. False when the site doesn't build with them (nothing changed then). Never with a run's id,
   * also when our own chat asked (EB9.1): a run is refused files the owner locked, and what this writes already
   * happened in their database. A run under way reads the files again before each of its own edits.
   */
  async save(
    project: Pick<ProjectEntity, 'id' | 'userId'>,
    edits: FileEdit[],
    summary: string,
  ): Promise<boolean> {
    const result = await this.code.applyEdits(project.id, project.userId, edits, {
      source: 'MIGRATION',
      summary,
    });
    if (result.ok || result.code === 'NOTHING_CHANGED') return true;
    this.logger.warn(
      `supabase.site_files_failed projectId=${project.id} code=${result.code} ${result.message.slice(0, 300)}`,
    );
    return false;
  }
}
