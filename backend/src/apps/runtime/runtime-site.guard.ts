import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import {
  AppAiSchema,
  AppAuthSchema,
  AppActionsSchema,
  AppSchemaSchema,
  APP_DATA_PATH,
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  isSampleMode,
} from '@repo/shared/app';
import { AppConfigService } from '../../config/app-config.service';
import { AppDbService } from '../app-db.service';
import { AppSiteService } from '../app-api/app-site.service';
import {
  previewEpochOf,
  previewHostSuffix,
  previewSecret,
  verifyPreviewLabel,
} from '../../preview/preview-token';
import { touchPreview } from './preview-activity';
import type { RuntimeSite } from './runtime-data.service';

export type RuntimeRequest = Request & { runtimeSite: RuntimeSite };
@Injectable()
export class RuntimeSiteGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    private readonly sites: AppSiteService,
    @InjectDataSource() private readonly db: DataSource,
    private readonly appDb: AppDbService,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.config.get('core').INTERACTIVE_APPS_ENABLED)
      throw new NotFoundException('Interactive apps are not enabled');
    context
      .switchToHttp()
      .getResponse<{ setHeader: (key: string, value: string) => void }>()
      .setHeader('Cache-Control', 'no-store');
    const req = context.switchToHttp().getRequest<RuntimeRequest>();
    const host = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
    const suffix = previewHostSuffix(this.config);
    if (host.endsWith(suffix)) {
      const id = await verifyPreviewLabel(
        host.slice(0, -suffix.length),
        previewSecret(this.config),
        (projectId) => previewEpochOf(this.db, projectId),
      );
      if (!id) throw new NotFoundException('Preview expired');
      // Preview API runs in the owner's API process, never grants the visitor owner privileges.
      // SHARED-DATA-PLAN SD3: a project using another's data previews with its home's preview data and setup.
      const projects = await this.db.query<{ id: string; homeId: string | null }[]>(
        `SELECT p.id, h.id AS "homeId" FROM projects p JOIN users u ON u.id=p."userId"
           LEFT JOIN projects h ON h.id=p."dataHomeId" AND h."userId"=p."userId" AND h."deletedAt" IS NULL
          WHERE p.id=$1 AND p."deletedAt" IS NULL AND u."suspendedAt" IS NULL`,
        [id],
      );
      if (!projects.length) throw new NotFoundException();
      const dataId = projects[0]!.homeId ?? id;
      // OFFER-PLAN OF4.6: a preview in use keeps its test data. Never holds up the request.
      void touchPreview(this.appDb, dataId).catch(() => undefined);
      const files = await this.db.query<{ path: string; content: string }[]>(
        `SELECT path,content FROM project_files
          WHERE ("projectId"=$1 AND path IN ('app/schema.json','app/settings.json','app/auth.json','app/actions.json','app/data.json'))
             OR ("projectId"=$2 AND path='app/ai.json')`,
        [dataId, id],
      );
      const map = new Map(
        files
          .filter((f) => f.path !== APP_DATA_PATH)
          .map((f) => [f.path, JSON.parse(f.content) as unknown]),
      );
      // BUILDER-ENHANCEMENTS K2: an app on sample data runs its preview with permissive access (never live).
      const sample = isSampleMode(files.find((f) => f.path === APP_DATA_PATH)?.content);
      req.runtimeSite = {
        projectId: dataId,
        ...(dataId === id ? {} : { siteProjectId: id }),
        env: 'preview',
        ...(sample ? { sample: true as const } : {}),
        definition: {
          schema: map.has('app/schema.json')
            ? AppSchemaSchema.parse(map.get('app/schema.json'))
            : null,
          settings: map.has('app/settings.json')
            ? AppSettingsSchema.parse(map.get('app/settings.json'))
            : DEFAULT_APP_SETTINGS,
          ...(map.has('app/auth.json')
            ? { auth: AppAuthSchema.parse(map.get('app/auth.json')) }
            : {}),
          // A saved actions file the current rules refuse (made before a check existed) disables actions only;
          // sign-in and data keep working, and calling an action says it doesn't exist.
          ...(() => {
            const actions = AppActionsSchema.safeParse(map.get('app/actions.json'));
            return map.has('app/actions.json') && actions.success ? { actions: actions.data } : {};
          })(),
          // AI-KEYS-PLAN AK3.3: the same for AI tasks: a file the rules refuse turns off only AI.
          ...(() => {
            const ai = AppAiSchema.safeParse(map.get('app/ai.json'));
            return map.has('app/ai.json') && ai.success ? { ai: ai.data } : {};
          })(),
        },
      };
      return true;
    }
    const site = await this.sites.resolveCurrent(req.headers.host);
    if (!site) throw new NotFoundException('App is not published');
    req.runtimeSite = { ...site, env: 'live' };
    return true;
  }
}
