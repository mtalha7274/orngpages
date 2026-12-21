import {
  type AppDefinition,
  dataShape,
  isProductFirst,
  isSampleMode,
  STORE_READINESS_TEXT,
} from '@repo/shared/app';
import { type PublishReadiness, SITE_BROKEN_MESSAGE } from '@repo/shared/publish';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { CodeStoreService } from '../code/code-store.service';
import type { ProjectEntity } from '../database/entities';
import { backendModeOf } from '@repo/shared/backend';
import { sitePlaceholders } from '../code/placeholders';
import { StoreOwnerService } from '../apps/store/store-owner.service';
import { AppRecordsService } from '../apps/app-records.service';
import { SupabasePublishCheckService } from '../integrations/supabase/supabase-publish-check.service';
import { runSeoChecks } from '../seo/checks';
import { searchSettingsOf } from '../seo/render/search-files';

/** The SEO findings the publish card shows too (the rest stay on the SEO page). */
const PUBLISH_SEO_FINDINGS = [
  'hidden',
  'description-missing',
  'title-duplicate',
  'h1-missing',
  'alt-missing',
] as const;

/** `GET /projects/:projectId/publish-readiness` (B10.1). */
@Injectable()
export class PublishReadinessService {
  constructor(
    private readonly code: CodeStoreService,
    private readonly store: StoreOwnerService,
    private readonly records: AppRecordsService,
    private readonly backend: SupabasePublishCheckService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * SD5: why a linked project can't publish yet: its home isn't live, or the home's live setup lacks a list or a role
   * this project's pages were built with (the home has changes it hasn't published). Null when it can.
   */
  private async dataHomeBlock(project: ProjectEntity): Promise<string | null> {
    const [home] = await this.dataSource.query<
      { name: string; status: string; definition: AppDefinition | null }[]
    >(
      `SELECT h.name, h.status, d."appDefinition" AS definition FROM projects h
         LEFT JOIN deployments d ON d.id = h."activeDeploymentId" AND d."projectId" = h.id
        WHERE h.id = $1 AND h."userId" = $2 AND h."deletedAt" IS NULL`,
      [project.dataHomeId, project.userId],
    );
    if (!home) return null;
    if (home.status !== 'PUBLISHED' || !home.definition?.schema) {
      return `This project uses the data of ${home.name}, which isn't published. Publish ${home.name} first.`;
    }
    const files = await this.code.readFiles(project.id);
    const needs = dataShape(files.get('app/schema.json'), files.get('app/auth.json'));
    const live = {
      collections: Object.keys(home.definition.schema.collections),
      roles: home.definition.auth?.roles ?? [],
    };
    const missing = [
      ...needs.collections.filter((name) => !live.collections.includes(name)),
      ...needs.roles.filter((role) => !live.roles.includes(role)).map((role) => `the ${role} role`),
    ];
    return missing.length > 0
      ? `${home.name} has data changes that aren't live yet (${missing.join(', ')}). Publish ${home.name} first, then this project.`
      : null;
  }

  /** C7.3: a code site must build, and should have a lead form and a title/description per page. */
  async check(project: ProjectEntity): Promise<PublishReadiness> {
    await this.code.ensureCode(project.id);
    const build = await this.code.buildCurrent(project.id);
    const blocking: string[] = [];
    const warnings: { code: string; message: string }[] = [];

    if (!build.ok) {
      blocking.push(SITE_BROKEN_MESSAGE);
    }
    // SHARED-DATA-PLAN SD5: a project using another's data goes live on its home's published data setup.
    const home = project.dataHomeId ? await this.dataHomeBlock(project) : null;
    if (home) {
      blocking.push(home);
    }
    // An app (sign-in, its own screens) isn't a business card: "visitors can only call or email you" and "add a phone
    // number" don't apply (Kindred, a dating app, was asked for both).
    const isApp = (build.manifest?.pages ?? []).some((page) => page.render === 'app');
    // LAUNCH-FIXES-PLAN L3.1: a site without a form still publishes; owners decide how customers reach them.
    // EN16: a store, app or tool is product first: no contact form is expected.
    if (
      build.ok &&
      build.formKeys.length === 0 &&
      !isApp &&
      !isProductFirst(project.intakeAnswers?.intent)
    ) {
      warnings.push({
        code: 'NO_CONTACT_FORM',
        message: 'No contact form yet, so visitors can only call or email you. The AI can add one.',
      });
    }
    // ANALYTICS-SEO-PLAN AS4.7: the SEO page's own check, so the publish card and that page agree. Only what matters
    // before going live; the rest waits on the SEO page.
    if (build.ok && build.manifest) {
      const findings = runSeoChecks({
        manifest: build.manifest,
        pages: build.pages,
        files: await this.code.readFiles(project.id),
        settings: project.siteSettings,
        search: searchSettingsOf(project.searchSettings),
        kind: project.intakeAnswers?.intent?.kind,
        published: true,
        brokenLinks: [],
      });
      for (const finding of findings) {
        const check = PUBLISH_SEO_FINDINGS.find((prefix) => finding.id.startsWith(prefix));
        if (check) {
          warnings.push({
            code: `SEO_${check.replaceAll('-', '_').toUpperCase()}`,
            message: `${finding.title}. The AI can fix it.`,
          });
        }
      }
    }
    const { phone, email } = project.siteSettings;
    if (!phone && !email && !isApp) {
      warnings.push({
        code: 'NO_CONTACT_INFO',
        message: 'Add a phone number or email so visitors can reach you.',
      });
    }
    // EXPERIENCE-PLAN U2.2: say exactly what's left, so "publish anyway" is an informed choice.
    const placeholders = sitePlaceholders(await this.code.readFiles(project.id));
    const count = (kind: string) =>
      placeholders
        .filter((placeholder) => placeholder.kind === kind)
        .reduce((sum, placeholder) => sum + placeholder.count, 0);
    const reviews = count('reviews');
    const details = count('facts') + count('text');
    if (reviews > 0) {
      warnings.push({
        code: 'PLACEHOLDER_REVIEWS',
        message: `${reviews} sample review${reviews === 1 ? '' : 's'} left. Replace ${reviews === 1 ? 'it' : 'them'} with real ones, or remove ${reviews === 1 ? 'it' : 'them'}.`,
      });
    }
    if (details > 0) {
      warnings.push({
        code: 'PLACEHOLDER_CONTENT',
        message: `${details} detail${details === 1 ? '' : 's'} still ${details === 1 ? 'shows' : 'show'} sample text (like a phone number or opening hours).`,
      });
    }
    // DYNAMIC-SITES-PLAN DY3.12: what stops buyers from ordering. Advice, never a block: the rest of the site is fine.
    const store = await this.store.overview(project);
    for (const issue of store.hasStore ? store.readiness : []) {
      warnings.push({
        code: `STORE_${issue.toUpperCase()}`,
        message: `Store: ${STORE_READINESS_TEXT[issue]}`,
      });
    }
    // BUILD-DEPTH-PLAN BD2.4: made-up records the AI added as a start. Advice: some owners publish to show a demo.
    const samples = await this.records.sampleCounts(project.id);
    const schema = Object.keys(samples).length > 0 ? await this.records.schema(project.id) : null;
    for (const [collection, sampleCount] of Object.entries(samples)) {
      const label = (schema?.collections[collection]?.label ?? collection).toLowerCase();
      warnings.push({
        code: 'SAMPLE_RECORDS',
        message: `${sampleCount} sample ${label} still show${sampleCount === 1 ? 's' : ''} on your project. Replace them with your own, or remove them.`,
      });
    }
    // BUILDER-ENHANCEMENTS K4: an app still on sample data publishes as a demo unless it's made real first.
    const sampleData = isApp && isSampleMode(await this.code.readFiles(project.id));
    if (sampleData) {
      warnings.push({
        code: 'SAMPLE_DATA',
        message:
          "Your app uses sample data. Published as it is, it's a demo: visitors see the samples and their changes stay in their own browser. Ask the AI to make it real to set up sign-in and saved data first.",
      });
    }
    // EXTERNAL-BACKEND-PLAN EB4.7: an owner's own Supabase, tried as a stranger before it goes live.
    const backend = await this.backend.check(project);
    if (!backend && backendModeOf(await this.code.readFiles(project.id)) === 'supabase') {
      warnings.push({
        code: 'SUPABASE_NOT_CONNECTED',
        message:
          'Your pages use a Supabase project that isn’t connected here any more, so who can see its data wasn’t checked.',
      });
    }
    if (backend) {
      blocking.push(...backend.blocking);
      warnings.push(...backend.warnings);
    }
    return {
      blocking,
      warnings,
      ...(sampleData ? { sampleData } : {}),
      ...(backend?.access ? { whoCanSeeWhat: backend.access } : {}),
    };
  }
}
