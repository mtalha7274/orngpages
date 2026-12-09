import { Injectable } from '@nestjs/common';
import { readManifest, type DeploymentManifest } from '../publishing/render-deployment';
import { StorageService } from '../storage/storage.service';

/** A deployment's manifest never changes once rendered, so this never needs invalidation — only bounded by
 * how many distinct deployments actually see traffic while the process is up. */
@Injectable()
export class DeploymentManifestCacheService {
  private readonly cache = new Map<string, DeploymentManifest>();

  constructor(private readonly storage: StorageService) {}

  /** `contentKey` and `prefix` (DY2.4): a data refresh's files have their own manifest. */
  async get(
    projectId: string,
    deploymentId: string,
    contentKey: string = deploymentId,
    prefix?: string,
  ): Promise<DeploymentManifest> {
    const cached = this.cache.get(contentKey);
    if (cached) {
      return cached;
    }
    const manifest = await readManifest(this.storage, projectId, deploymentId, prefix);
    this.cache.set(contentKey, manifest);
    return manifest;
  }
}
