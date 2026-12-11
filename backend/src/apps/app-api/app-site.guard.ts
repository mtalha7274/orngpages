import {
  CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { AppSchemaSchema, AppSettingsSchema, DEFAULT_APP_SETTINGS } from '@repo/shared/app';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import { updateContext } from '../../observability/request-context';
import {
  previewEpochOf,
  previewHostSuffix,
  previewSecret,
  verifyPreviewLabel,
} from '../../preview/preview-token';
import { type AppSite, AppSiteService } from './app-site.service';

interface RequestWithAppSite extends Request {
  appSite?: AppSite;
}

/** DY1.5: every `/_api` route. 404 for hosts without a live app, like a path that doesn't exist. */
@Injectable()
export class AppSiteGuard implements CanActivate {
  constructor(
    private readonly sites: AppSiteService,
    private readonly config: AppConfigService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithAppSite>();
    const site =
      (await this.previewSite(request.headers.host)) ??
      (await this.sites.resolve(request.headers.host));
    if (!site) {
      // Read by the store islands (the preview, a site that isn't published yet).
      throw new NotFoundException('Ordering works once this site is published.');
    }
    // SHARED-DATA-PLAN: a site using another project's data has no shop; orders go to the shop's own site.
    const [linked] = await this.db.query<{ dataHomeId: string | null }[]>(
      `SELECT "dataHomeId" FROM projects WHERE id = $1`,
      [site.projectId],
    );
    if (linked?.dataHomeId) {
      throw new NotFoundException("This site doesn't take orders.");
    }
    request.appSite = site;
    updateContext({ projectId: site.projectId });
    return true;
  }

  /**
   * PROTOTYPE-QUALITY-PLAN PQ2.5: the builder's signed preview host (answered by the api process) is the draft's
   * store, taking test orders. Null for any other host; an expired or forged label is a 404 like an unknown host.
   */
  private async previewSite(rawHost: string | undefined): Promise<AppSite | null> {
    const host = (rawHost ?? '').toLowerCase().replace(/:\d+$/, '');
    const suffix = previewHostSuffix(this.config);
    if (!host.endsWith(suffix)) {
      return null;
    }
    const projectId = await verifyPreviewLabel(
      host.slice(0, -suffix.length),
      previewSecret(this.config),
      (id) => previewEpochOf(this.db, id),
    );
    if (!projectId) {
      throw new NotFoundException('This preview has expired.');
    }
    const files = await this.db.query<{ path: string; content: string }[]>(
      `SELECT f.path, f.content FROM project_files f
         JOIN projects p ON p.id = f."projectId" JOIN users u ON u.id = p."userId"
        WHERE f."projectId" = $1 AND f.path IN ('app/schema.json', 'app/settings.json')
          AND p."deletedAt" IS NULL AND u."suspendedAt" IS NULL`,
      [projectId],
    );
    const read = (path: string) => {
      const file = files.find((entry) => entry.path === path);
      return file ? (JSON.parse(file.content) as unknown) : undefined;
    };
    const schema = AppSchemaSchema.safeParse(read('app/schema.json'));
    if (!schema.success) {
      return null;
    }
    const settings = AppSettingsSchema.safeParse(read('app/settings.json'));
    return {
      projectId,
      deploymentId: 'preview',
      definition: {
        schema: schema.data,
        settings: settings.success ? settings.data : DEFAULT_APP_SETTINGS,
      },
      host,
      platformHost: false,
      env: 'preview',
    };
  }
}

/** The site `AppSiteGuard` resolved. */
export const CurrentAppSite = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AppSite => {
    const site = ctx.switchToHttp().getRequest<RequestWithAppSite>().appSite;
    if (!site) {
      throw new Error('CurrentAppSite() used without AppSiteGuard');
    }
    return site;
  },
);
