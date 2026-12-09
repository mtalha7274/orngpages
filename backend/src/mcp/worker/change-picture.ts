import { type ActivityStep, FILE_TOOLS, type LogPicture } from '@repo/shared/mcp';
import { Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import { SiteScreenshotService } from '../../code/build/site-screenshots';
import { CodeStoreService } from '../../code/code-store.service';
import { changePictureKey, ProjectLogService } from '../../project-log/project-log.service';
import { StorageService } from '../../storage/storage.service';
import type { McpChangePictureJob } from './screenshot-jobs';

/** The "Your sites" thumbnail's size: the top of the page at 16:10, like a browser window. */
const WIDTH = 640;
const HEIGHT = 400;

/**
 * MF11.7: the page a card's picture shows: the one that changed last in the stretch (a new page first), if the site
 * still has it as a page we can render; else the home page.
 */
export function picturePath(steps: readonly ActivityStep[], pages: ReadonlySet<string>): string {
  for (const step of steps.toReversed()) {
    const facts = step.changes;
    const candidates = [...(facts?.added ?? []), ...(facts?.pages ?? [])].map((page) => page.path);
    const hit = candidates.toReversed().find((path) => pages.has(path) && !path.includes(':'));
    if (hit) return hit;
  }
  return '/';
}

/**
 * MCP-FIRST-PLAN MF11.7 (worker): renders a card's picture after an app's work: its newest activity entry, the site
 * as it is now, at desktop width, with the same build as the "Your sites" thumbnail (no visitors' records). Stored
 * with the project's uploads; the pictures no longer shown are deleted. Nothing here fails loudly: a card without a
 * picture is fine.
 */
@Injectable()
export class ChangePictureRenderer {
  private readonly logger = new Logger(ChangePictureRenderer.name);

  constructor(
    private readonly code: CodeStoreService,
    private readonly screenshots: SiteScreenshotService,
    private readonly storage: StorageService,
    private readonly log: ProjectLogService,
  ) {}

  async run(job: McpChangePictureJob): Promise<LogPicture | null> {
    const entry = await this.log.latestActivity(job.projectId, job.grantId);
    if (!entry) return null;
    const data = entry.data as { steps?: ActivityStep[]; picture?: LogPicture };
    const steps = data.steps ?? [];
    const last = steps.findLast((step) => step.versionId && FILE_TOOLS.has(step.tool));
    // Nothing saved in this stretch, or its picture is already of the newest change.
    if (!last?.versionId || data.picture?.versionId === last.versionId) return null;
    const build = await this.code.buildCurrent(job.projectId, 'static');
    if (!build.ok) return null;
    const path = picturePath(steps, new Set(Object.keys(build.pages)));
    const shots = await this.screenshots.capture(build, path, { mobile: false });
    if (!shots) return null;
    const image = await sharp(shots.desktop)
      .resize({ width: WIDTH, height: HEIGHT, fit: 'cover', position: 'top' })
      .webp({ quality: 78 })
      .toBuffer();
    const key = changePictureKey(job.projectId, last.versionId);
    await this.storage.putObject('assets', key, image, 'image/webp');
    const picture: LogPicture = {
      url: this.storage.publicUrl(key),
      path,
      versionId: last.versionId,
      at: new Date().toISOString(),
    };
    const dropped = await this.log.setPicture(
      { id: job.projectId, userId: job.userId },
      entry.id,
      picture,
    );
    await Promise.all(
      dropped.map((old) =>
        this.storage
          .deleteObject('assets', changePictureKey(job.projectId, old.versionId))
          .catch((error: unknown) =>
            this.logger.warn(
              `mcp.change_picture.delete_failed project=${job.projectId} ${error instanceof Error ? error.message : String(error)}`,
            ),
          ),
      ),
    );
    return picture;
  }
}
