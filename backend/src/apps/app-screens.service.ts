import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type Browser, chromium, type Page } from 'playwright';
import sharp from 'sharp';
import { Repository } from 'typeorm';
import type { PageCheck } from '../code/build/site-screenshots';
import { AppConfigService } from '../config/app-config.service';
import { ProjectFileEntity } from '../database/entities';
import { previewUrlForId } from '../preview/preview-token';
import { AppDbService } from './app-db.service';
import { memberRoleOf, openPreviewSession, type PreviewSession } from './preview-session';

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
/** As much of each screen as the reviewer reads (the site check's limits). */
const MAX_HEIGHT = { desktop: 2_400, phone: 2_800 };
const OUTPUT_WIDTH = { desktop: 1_024, phone: 390 };
const LOAD_TIMEOUT_MS = 15_000;
/** Data, images and the session settle after the first paint. */
const SETTLE_MS = 800;

/**
 * BUILDER-QUALITY-PLAN BQ6.1: app screens as a signed-in member sees them, for the visual review. Statically an app
 * page renders as an empty shell; this opens the real preview (with its test data) in a browser as a temporary test
 * member, on desktop and a phone, the way verify_project tests journeys. The member and anything it wrote are removed
 * afterwards. Null without interactive apps or a browser, so the review is skipped rather than failing the run.
 */
@Injectable()
export class AppScreensService {
  private readonly logger = new Logger(AppScreensService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly db: AppDbService,
    @InjectRepository(ProjectFileEntity)
    private readonly files: Repository<ProjectFileEntity>,
  ) {}

  async capture(projectId: string, paths: readonly string[]): Promise<PageCheck[] | null> {
    if (!this.config.get('core').INTERACTIVE_APPS_ENABLED || paths.length === 0) {
      return null;
    }
    let browser: Browser;
    try {
      browser = await chromium.launch();
    } catch (error) {
      this.logger.warn(`app_screens.no_browser ${String(error).slice(0, 200)}`);
      return null;
    }
    const origin = new URL((await previewUrlForId(this.config, this.files.manager, projectId)).url)
      .origin;
    // J5/J6: the screens as the owner first sees them, signed in as the demo member with its sample likes, matches
    // and messages, when the app has one. Otherwise a temporary member, removed after.
    let session: PreviewSession;
    try {
      session = await openPreviewSession(
        this.db,
        projectId,
        origin,
        await this.memberRole(projectId),
        (error) => this.logger.warn(`app_screens.cleanup_failed ${String(error).slice(0, 200)}`),
      );
    } catch (error) {
      await browser.close();
      throw error;
    }
    try {
      const checks: PageCheck[] = [];
      for (const path of paths) {
        try {
          // eslint-disable-next-line no-await-in-loop -- a screen or three, one at a time keeps the browser light
          checks.push(await this.screen(browser, origin, session.cookie, path));
        } catch (error) {
          this.logger.warn(`app_screens.failed path=${path} ${String(error).slice(0, 200)}`);
        }
      }
      return checks;
    } finally {
      await browser.close();
      await session.close();
    }
  }

  /** One screen on desktop and on a phone, with the browser errors it raised. */
  private async screen(
    browser: Browser,
    origin: string,
    cookie: PreviewSession['cookie'],
    path: string,
  ): Promise<PageCheck> {
    const errors: string[] = [];
    const open = async (
      viewport: { width: number; height: number },
      maxHeight: number,
      width: number,
    ): Promise<Uint8Array> => {
      // Reduced motion: `reveal` blocks below the fold show in a full-page shot (BQ8.2).
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      try {
        await context.addCookies([cookie]);
        const page = await context.newPage();
        page.on('pageerror', (error) => errors.push(error.message));
        await page
          .goto(`${origin}${path}`, { waitUntil: 'networkidle', timeout: LOAD_TIMEOUT_MS })
          .catch(() => undefined);
        await page.waitForTimeout(SETTLE_MS);
        return await shot(page, viewport.width, maxHeight, width);
      } finally {
        await context.close();
      }
    };
    const [desktop, mobile] = await Promise.all([
      open(DESKTOP, MAX_HEIGHT.desktop, OUTPUT_WIDTH.desktop),
      open(PHONE, MAX_HEIGHT.phone, OUTPUT_WIDTH.phone),
    ]);
    const problems = [...new Set(errors)]
      .slice(0, 3)
      .map((message) => `The screen raised an error in the browser: ${message.slice(0, 200)}`);
    return { path, desktop, mobile, problems };
  }

  /** The role a new member gets (`app/auth.json`), so the screens are the ones most visitors see. */
  private async memberRole(projectId: string): Promise<string> {
    const file = await this.files.findOne({ where: { projectId, path: 'app/auth.json' } });
    return memberRoleOf(file?.content);
  }
}

async function shot(
  page: Page,
  viewportWidth: number,
  maxHeight: number,
  width: number,
): Promise<Uint8Array> {
  const height = await page.evaluate<number>('document.documentElement.scrollHeight');
  const png = await page.screenshot({
    type: 'png',
    fullPage: true,
    clip: { x: 0, y: 0, width: viewportWidth, height: Math.min(Math.max(height, 1), maxHeight) },
  });
  return new Uint8Array(
    await sharp(png).resize({ width, withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer(),
  );
}
