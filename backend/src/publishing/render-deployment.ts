import type { CloneOrigins } from '../site-host/clone-origins';
import { createHash } from 'node:crypto';
import type { AppDemoData } from '@repo/shared/app';
import type { PrerenderApp } from '../code/build/prerender';
import type { SiteBuildService } from '../code/build/site-build.service';
import {
  fileForPagePath,
  type PageStamp,
  renderCodeSite,
  type SiteSeoInput,
} from '../code/publish/render-code-site';
import type { DeploymentSnapshot } from '../database/entities';
import type { Redirect } from '../seo/redirects/redirect-rules';
import { storageKeys, type StorageService } from '../storage/storage.service';

export interface DeploymentManifest {
  /** `hash` (DY2.4): sha1 of the body, so a data refresh purges only pages that changed. Older manifests lack it. */
  files: { path: string; contentType: string; hash?: string }[];
  /** `self` (DY3.2): the store islands file is loaded from the site's own origin. `frames` (SF8.5): extra frame-src. */
  cspHashes: {
    scripts: string[];
    styles: string[];
    self?: boolean;
    frames?: string[];
    /** CLONE-ORIGINAL-PLAN CO6.1: a cloned site's original addresses. */
    origins?: CloneOrigins;
    /** OPEN-SOURCE-PLAN OS0.7: another server's OrngBot popup (its script, calls and logo). */
    widget?: string[];
    /** EXTERNAL-BACKEND-PLAN EB3.4: the site's own Supabase project (its ref), when app pages use it. */
    supabase?: string;
  };
  formKeys: string[];
  contentVersion: number;
  /** ANALYTICS-SEO-PLAN AS1.7: old addresses the sites host answers with 301 (only to pages this render has). */
  redirects?: Redirect[];
  /** AS1.7.3: each record page's record id, so the next render can tell a product whose link changed. */
  recordIds?: Record<string, string>;
  /** AS1.4: each sitemap page's content stamp, for the next render's `lastmod`. */
  stamps?: Record<string, PageStamp>;
}

export interface RenderDeploymentInput {
  projectId: string;
  deploymentId: string;
  contentVersion: number;
  snapshot: DeploymentSnapshot;
  siteUrl: string;
  formEndpoint: string;
  turnstileSiteKey?: string;
  /** DYNAMIC-SITES-PLAN DY2.2: the live records, for sites with an app. */
  app?: PrerenderApp;
  /** AS1.7: the site's redirects. */
  redirects?: Redirect[];
  /** AS1: search settings, structured-data facts, icons and the last render's stamps. */
  seo?: SiteSeoInput;
  /** ORNGBOT-PLAN OB10.3: the chat assistant's popup, when the project has it (SF8.5: and its widget host). */
  assistant?: { publicId: string; frameOrigin?: string; script?: string; origins?: string[] };
  /** SECURITY-FIXES-PLAN SF2.1: the "Report abuse" link, when reports are on. */
  reportLink?: { url: string; everyPage: boolean };
  /** K4: an app published on sample data: a demo, with its sample data in its pages. */
  demo?: AppDemoData;
  /** Where the business is, for the money of an app without `app/settings.json` (`RenderCodeSiteInput.country`). */
  country?: string | null;
}

/** B10.2.2: render the immutable snapshot to static files, upload them under
 * `sites/{projectId}/{deploymentId}/` (or `prefix`: a data refresh's `…/r<revision>/`, DY2.4), and write
 * `manifest.json` alongside them. */
export async function renderAndUploadDeployment(
  storage: StorageService,
  input: RenderDeploymentInput,
  builder: SiteBuildService,
  prefix = storageKeys.siteDeployment(input.projectId, input.deploymentId),
): Promise<DeploymentManifest & { renderMs: number; uploadMs: number }> {
  const renderStart = Date.now();
  // Every deployment since CODE-SITE-PLAN C7 snapshots the site's code; section-era deployments are only ever
  // restored from their uploaded files (rollback), never rendered again (C9).
  const code = input.snapshot.code;
  if (!code) {
    throw new Error(`Deployment ${input.deploymentId} has no code snapshot to render`);
  }
  const result = await renderCodeSite(builder, {
    files: new Map(Object.entries(code)),
    siteUrl: input.siteUrl,
    publishedAt: new Date(),
    formEndpoint: input.formEndpoint,
    turnstileSiteKey: input.turnstileSiteKey,
    siteSettings: input.snapshot.siteSettings,
    assets: input.snapshot.assets,
    app: input.app,
    seo: input.seo,
    assistant: input.assistant,
    reportLink: input.reportLink,
    demo: input.demo,
    country: input.country,
  });

  const renderMs = Date.now() - renderStart;
  const files = [...result.files, ...result.iconFiles];
  const uploadStart = Date.now();
  await Promise.all(
    files.map((file) =>
      storage.putObject('sites', `${prefix}${file.path}`, file.body, file.contentType),
    ),
  );

  const formKeys = (input.snapshot.forms ?? []).map((form) => form.formKey);

  const manifest: DeploymentManifest = {
    files: files.map((file) => ({
      path: file.path,
      contentType: file.contentType,
      hash: createHash('sha1').update(file.body).digest('hex'),
    })),
    cspHashes: result.cspHashes,
    formKeys,
    contentVersion: input.contentVersion,
    redirects: liveRedirects(
      input.redirects ?? [],
      files.map((file) => file.path),
    ),
    recordIds: recordIdsOf(input.app),
    stamps: result.stamps,
  };
  await storage.putObject(
    'sites',
    `${prefix}manifest.json`,
    JSON.stringify(manifest),
    'application/json',
  );
  return { ...manifest, renderMs, uploadMs: Date.now() - uploadStart };
}

export async function readManifest(
  storage: StorageService,
  projectId: string,
  deploymentId: string,
  prefix = storageKeys.siteDeployment(projectId, deploymentId),
): Promise<DeploymentManifest> {
  const stream = await storage.getObjectStream('sites', `${prefix}manifest.json`);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as DeploymentManifest;
}

/** `path → record id` for every record page of a render. */
export function recordIdsOf(app: PrerenderApp | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(app?.recordPages ?? {}).map(([path, ref]) => [path, ref.record.id]),
  );
}

/** The redirects worth shipping: not from a page this render has (the page wins), and only to one it has (or to an
 * app's routes, which its shell answers). */
export function liveRedirects(redirects: Redirect[], files: string[]): Redirect[] {
  const have = new Set(files);
  const shell = have.has('app-shell.html');
  return redirects.filter(
    (redirect) =>
      !have.has(fileForPagePath(redirect.fromPath)) &&
      (shell || have.has(fileForPagePath(redirect.toPath))),
  );
}
