import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CodeStoreService } from '../../code/code-store.service';
import {
  EXPORT_IMAGE_LIMIT_BYTES,
  exportSecretNames,
  exportTree,
  type ExportTreeResult,
} from '../../code/export';
import { AppConfigService } from '../../config/app-config.service';
import { StorageService } from '../../storage/storage.service';

/**
 * CE5.4: what a push sends: `exportTree` (CE2), the same files as the download, so the two always match. Images of
 * this project's own uploads are read from storage (never over HTTP); a format upgrade (`EXPORT_FORMAT_VERSION`)
 * reaches each repo with that project's next change (CE5.6).
 */
@Injectable()
export class GitHubExportSource {
  constructor(
    private readonly store: CodeStoreService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * `files`: the project's files as they are now, or as they were (GC10.2, a base to compare with). `repoImages`: the
   * images the repo holds under its own names (GC10.4).
   */
  async load(
    projectId: string,
    files?: ReadonlyMap<string, string>,
    repoImages?: ReadonlyMap<string, string>,
  ): Promise<ExportTreeResult> {
    // CLONE-IMPORT-PLAN LF4.3: the owner's own form address when they set one.
    const [project] = await this.dataSource.query<{ formEndpointUrl: string | null }[]>(
      `SELECT "formEndpointUrl" FROM projects WHERE id = $1`,
      [projectId],
    );
    return exportTree(files ?? (await this.store.readFiles(projectId)), {
      projectId,
      formEndpoint:
        project?.formEndpointUrl ??
        `${this.config.get('core').APP_URL.replace(/\/+$/, '')}/api/v1/forms/${projectId}`,
      assetsBaseUrl: this.config.get('storage').ASSETS_PUBLIC_BASE_URL,
      readAsset: (key) => this.readAsset(projectId, key),
      // CE6.2: secret names (never values) in `.env.example`, like the download.
      secretNames: await exportSecretNames(this.dataSource.manager, projectId),
      ...(repoImages ? { repoImages } : {}),
    });
  }

  /** CE2.6: only this project's own assets, with the export's size cap (same rule as the download). */
  private async readAsset(projectId: string, key: string): Promise<Uint8Array | null> {
    if (!key.startsWith(`assets/${projectId}/`) || key.includes('..')) return null;
    try {
      const stream = await this.storage.getObjectStream('assets', key);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        size += buffer.byteLength;
        if (size > EXPORT_IMAGE_LIMIT_BYTES) {
          stream.destroy();
          return new Uint8Array(EXPORT_IMAGE_LIMIT_BYTES + 1);
        }
        chunks.push(buffer);
      }
      return new Uint8Array(Buffer.concat(chunks));
    } catch {
      return null;
    }
  }
}
