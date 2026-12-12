/* oxlint-disable no-await-in-loop -- a browser is driven one step at a time, and the undo runs in order. */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { SiteManifest } from '@repo/shared';
import type Redis from 'ioredis';
import type { Browser, BrowserContext, Locator, Page } from 'playwright';
import { In, Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import { ProjectFileEntity } from '../../database/entities';
import { previewUrlForId } from '../../preview/preview-token';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { AppDbService } from '../app-db.service';
import { memberRoleOf, openPreviewSession, type PreviewSession } from '../preview-session';
import { appendRecordEvent } from '../runtime/runtime-state';
import { AppSeedService } from '../seed/app-seed.service';
import {
  actionMessages,
  controlText,
  isAuthForm,
  isDestructive,
  isIntendedRefusal,
  mayReachServer,
  planButtons,
  planFills,
  PROBE_BUDGET_MS,
  PROBE_MAX_PROBLEMS,
  type ProbeButton,
  type ProbeField,
  type ProbeProblem,
  problemKey,
  serverMessage,
  submitButton,
  writeTarget,
} from './app-probe';

/** What one probe found, and where it looked. */
export interface AppProbeResult {
  /** The pages it opened and tried (a page showing a sign-in screen is left out). */
  paths: string[];
  problems: ProbeProblem[];
  /** Controls pressed and forms sent, for the log. */
  pressed: number;
  ms: number;
}

export interface AppProbeOptions {
  /** The preview's origin; tests serve it on their own port. */
  origin?: string;
  budgetMs?: number;
}

/** Undo can't be promised for a preview bigger than this, so it isn't probed. */
const MAX_SNAPSHOT_ROWS = 5_000;
const VIEWPORT = { width: 1280, height: 900 };
const NAV_TIMEOUT_MS = 10_000;
const IDLE_TIMEOUT_MS = 4_000;
/** Quiet this long after the last request: the screen has its data. */
const SETTLE_MS = 250;
const STEP_TIMEOUT_MS = 2_000;
/** A press gets at least this long for its saves to start, and at most WRITE_WAIT_MS for them to answer. */
const QUIET_MS = 700;
const WRITE_WAIT_MS = 3_500;
/** The probe gives up this long after its budget, whatever it's waiting on. */
const HARD_STOP_MS = 8_000;
const MAX_FORMS_PER_PAGE = 3;

interface SnapshotRow {
  id: string;
  collection: string;
  data: Record<string, unknown>;
  slug: string | null;
  position: number;
  stock: number | null;
  sample: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

interface Snapshot {
  /** The database's clock when it was taken: every write after it is the probe's. */
  at: Date;
  rows: Map<string, SnapshotRow>;
}

/** The page under test and the control being pressed, so a refused save is put down to it. */
interface Recorder {
  path: string;
  title?: string;
  control: string | null;
  /** Errors are only the probe's after a press (the screens check reports the ones raised on opening). */
  pressing: boolean;
  pending: number;
  pressed: number;
  problems: ProbeProblem[];
  reads: Promise<void>[];
  actionMessages: ReadonlySet<string>;
}

/** In the page: the buttons under `root`, each marked so it can be found again. */
const SCAN_BUTTONS = `(root) => {
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[aria-hidden="true"],[inert]');
  };
  let next = Number(document.body.dataset.orngProbeNext || 0);
  const out = [];
  for (const el of (root || document).querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]')) {
    if (!shown(el)) continue;
    if (!el.hasAttribute('data-orng-probe-b')) el.setAttribute('data-orng-probe-b', String(next++));
    out.push({
      index: Number(el.getAttribute('data-orng-probe-b')),
      text: (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('title') || '').trim(),
      inForm: !!el.closest('form'),
      inDialog: !!el.closest('[role="dialog"],[role="alertdialog"],dialog'),
      inItem: !!el.closest('li,tr,article,[role="listitem"],[role="row"],[role="article"],[data-slot="card"]'),
      inNav: !!el.closest('nav'),
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
      menu: ['menu', 'listbox', 'true'].includes(el.getAttribute('aria-haspopup') || ''),
      type: (el.getAttribute('type') || '').toLowerCase(),
      tag: el.tagName.toLowerCase(),
    });
  }
  document.body.dataset.orngProbeNext = String(next);
  return out;
}`;

/** In the page: the visible forms, in order, with what tells a sign-in or a search form apart. */
const SCAN_FORMS = `() => {
  let next = Number(document.body.dataset.orngProbeForms || 0);
  const out = [];
  for (const form of document.querySelectorAll('form')) {
    const box = form.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || form.closest('[aria-hidden="true"],[inert]')) continue;
    if (!form.hasAttribute('data-orng-probe-form')) form.setAttribute('data-orng-probe-form', String(next++));
    const fields = [...form.querySelectorAll('input:not([type="hidden"]), textarea, select, [role="combobox"], [role="checkbox"], [role="switch"]')];
    out.push({
      index: Number(form.getAttribute('data-orng-probe-form')),
      text: [form.getAttribute('aria-label') || '', (form.innerText || '').slice(0, 300)].join(' '),
      password: !!form.querySelector('input[type="password"]'),
      signIn: !!form.querySelector('#sign-in-email') || !!form.closest('[data-orngpages-signin]'),
      search: form.getAttribute('role') === 'search' || (fields.length > 0 && fields.every((el) => el.type === 'search')),
      fields: fields.length,
    });
  }
  document.body.dataset.orngProbeForms = String(next);
  return out;
}`;

/** In the page: the fields under `root` someone fills in, each marked. Hidden, disabled and read-only ones aren't. */
const SCAN_FIELDS = `(root) => {
  let next = Number(document.body.dataset.orngProbeFields || 0);
  const labelOf = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria;
    if (el.id) {
      const label = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (label) return label.innerText || '';
    }
    const wrap = el.closest('label');
    if (wrap) return wrap.innerText || '';
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const label = document.getElementById(by.split(' ')[0]);
      if (label) return label.innerText || '';
    }
    return '';
  };
  const out = [];
  for (const el of root.querySelectorAll('input, textarea, select, [role="combobox"], [role="checkbox"], [role="switch"]')) {
    const aria = !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
    if (el.disabled || el.readOnly || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-readonly') === 'true') continue;
    if (el.closest('[aria-hidden="true"],[inert]')) continue;
    const box = el.getBoundingClientRect();
    const offScreen = box.right <= 0 || box.left >= document.documentElement.clientWidth;
    if (box.width === 0 || box.height === 0 || offScreen) continue;
    if (!el.hasAttribute('data-orng-probe-f')) el.setAttribute('data-orng-probe-f', String(next++));
    const role = el.getAttribute('role') || '';
    out.push({
      key: el.getAttribute('data-orng-probe-f'),
      aria,
      tag: role === 'combobox' && aria ? 'combobox' : aria ? 'input' : el.tagName.toLowerCase(),
      type: aria ? (role === 'combobox' ? '' : 'checkbox') : (el.getAttribute('type') || (el.tagName === 'INPUT' ? 'text' : '')).toLowerCase(),
      name: el.getAttribute('name') || el.id || '',
      label: labelOf(el).trim().slice(0, 80),
      placeholder: el.getAttribute('placeholder') || '',
      value: aria ? '' : String(el.value || ''),
      checked: aria ? el.getAttribute('aria-checked') === 'true' || el.getAttribute('data-state') === 'checked' : !!el.checked,
      required: el.required === true || el.getAttribute('aria-required') === 'true',
      min: el.getAttribute('min') || '',
      max: el.getAttribute('max') || '',
      step: el.getAttribute('step') || '',
      maxLength: typeof el.maxLength === 'number' && el.maxLength > 0 ? el.maxLength : 0,
      pattern: el.getAttribute('pattern') || '',
      options: el.tagName === 'SELECT' ? [...el.options].map((o) => ({ value: o.value, text: o.text, disabled: o.disabled })) : [],
    });
  }
  document.body.dataset.orngProbeFields = String(next);
  return out;
}`;

/** A request that stays open (the live stream, the preview's own notices): only the page's code and its data reads
 * count towards "loaded". */
function lasting(request: { url(): string; resourceType(): string }): boolean {
  const type = request.resourceType();
  if (type === 'document' || type === 'script' || type === 'stylesheet') return false;
  return (
    !(type === 'fetch' || type === 'xhr') ||
    !request.url().includes('/_api/v1/') ||
    /\/_api\/v1\/live(?:\/|\?|$)/.test(request.url())
  );
}

/** In the page: sets a value the way typing would, for inputs Playwright can't fill (range, color). */
const SET_VALUE = `(el, value) => {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}`;

const SIGN_IN_SHOWING = `document.documentElement.hasAttribute('data-orngpages-signin') || !!document.querySelector('#sign-in-email')`;
const OPEN_DIALOG = `[role="dialog"]:visible, [role="alertdialog"]:visible, dialog[open]`;
/** In the page: marks the open dialog (the last one opened) as the root to fill; false when none is open. */
const MARK_DIALOG = `(() => {
  for (const old of document.querySelectorAll('[data-orng-probe-root]')) old.removeAttribute('data-orng-probe-root');
  const open = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],dialog[open]')].filter((el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
  const dialog = open[open.length - 1];
  if (dialog) dialog.setAttribute('data-orng-probe-root', '1');
  return !!dialog;
})()`;

type ScannedButton = ProbeButton & { type: string; tag: string };
type ScannedField = ProbeField & { aria: boolean };
interface ScannedForm {
  index: number;
  text: string;
  password: boolean;
  signIn: boolean;
  search: boolean;
  fields: number;
}

/**
 * The interaction probe (free, no model call): after a build, the app's screens are opened in the real preview as the
 * demo member (else a temporary member), every form is filled in with plausible values and sent, buttons that open
 * one ("Add", "New", "+") are pressed and their form sent, and simple actions in lists (vote, like, RSVP, done) are
 * pressed once each. A save the server refuses (a 4xx or 5xx on a record or action write) is a problem, with the
 * server's own words; so is an error thrown right after a press. Nothing destructive is pressed, and requests that
 * aren't record or action writes (signing out, a lead form, an upload, a checkout) never leave the browser. What the
 * probe saved is undone afterwards from a snapshot of the preview's records, so the sample data is as it was.
 */
@Injectable()
export class AppProbeService {
  private readonly logger = new Logger(AppProbeService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly db: AppDbService,
    private readonly seeds: AppSeedService,
    @InjectRepository(ProjectFileEntity)
    private readonly files: Repository<ProjectFileEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** Null when nothing ran: apps off, no pages, no browser, or a preview too big to undo. */
  async probe(
    projectId: string,
    paths: readonly string[],
    options: AppProbeOptions = {},
  ): Promise<AppProbeResult | null> {
    if (!this.config.get('core').INTERACTIVE_APPS_ENABLED || paths.length === 0) {
      return null;
    }
    const started = Date.now();
    // A sample-data load running during the probe would be undone with it: it finishes first.
    await this.seeds.ensureLoaded(projectId).catch(() => null);
    const files = new Map(
      (
        await this.files.find({
          where: { projectId, path: In(['site.json', 'app/auth.json', 'app/actions.json']) },
          select: { path: true, content: true },
        })
      ).map((file) => [file.path, file.content]),
    );
    const titles = pageTitles(files.get('site.json'));
    let browser: Browser;
    try {
      const { chromium } = await import('playwright');
      browser = await chromium.launch();
    } catch (error) {
      this.logger.warn(`app_probe.no_browser ${String(error).slice(0, 200)}`);
      return null;
    }
    const origin =
      options.origin ??
      new URL((await previewUrlForId(this.config, this.files.manager, projectId)).url).origin;
    let snapshot: Snapshot | null = null;
    let session: PreviewSession | null = null;
    const recorder: Recorder = {
      path: '',
      control: null,
      pressing: false,
      pending: 0,
      pressed: 0,
      problems: [],
      reads: [],
      actionMessages: actionMessages(files.get('app/actions.json')),
    };
    const probed: string[] = [];
    try {
      snapshot = await this.snapshot(projectId);
      if (!snapshot) {
        this.logger.warn(`app_probe.skipped projectId=${projectId} reason=too_many_rows`);
        return null;
      }
      session = await openPreviewSession(
        this.db,
        projectId,
        origin,
        memberRoleOf(files.get('app/auth.json')),
        (error) =>
          this.logger.warn(`app_probe.session_cleanup_failed ${String(error).slice(0, 200)}`),
      );
      const budget = options.budgetMs ?? PROBE_BUDGET_MS;
      const deadline = Date.now() + budget;
      const context = await this.context(browser, origin, session, recorder);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        (async () => {
          for (const path of paths) {
            if (Date.now() >= deadline) break;
            recorder.path = path;
            recorder.title = titles.get(path);
            try {
              if (await this.probePage(context, origin, path, deadline, recorder)) {
                probed.push(path);
              }
            } catch (error) {
              this.logger.warn(`app_probe.page_failed path=${path} ${String(error).slice(0, 200)}`);
            }
          }
        })(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, budget + HARD_STOP_MS);
        }),
      ]);
      clearTimeout(timer);
      // Saves still on their way finish before the browser goes, so the undo sees them.
      await waitFor(() => recorder.pending === 0, WRITE_WAIT_MS);
      await Promise.race([Promise.allSettled(recorder.reads), sleep(2_000)]);
    } finally {
      await browser.close().catch(() => undefined);
      await session?.close();
      if (snapshot) {
        await this.restore(projectId, snapshot).catch((error: unknown) =>
          this.logger.error(
            `app_probe.undo_failed projectId=${projectId} ${String(error).slice(0, 300)}`,
          ),
        );
      }
    }
    const problems = cleanProblems(recorder.problems);
    const ms = Date.now() - started;
    this.logger.log(
      `app_probe projectId=${projectId} pages=${probed.join(',')} pressed=${recorder.pressed} problems=${problems.length} ms=${ms}`,
    );
    return { paths: probed, problems, pressed: recorder.pressed, ms };
  }

  /** A signed-in context whose only way out is the preview's own reads and record writes. */
  private async context(
    browser: Browser,
    origin: string,
    session: PreviewSession,
    recorder: Recorder,
  ): Promise<BrowserContext> {
    const context = await browser.newContext({ viewport: VIEWPORT, reducedMotion: 'reduce' });
    await context.addCookies([session.cookie]);
    await context.route('**/*', (route) => {
      const request = route.request();
      // Looks don't matter here: photos, fonts and other sites' files aren't fetched, which keeps each load quick.
      if (
        !request.url().startsWith(origin) ||
        ['image', 'media', 'font'].includes(request.resourceType())
      ) {
        return route.abort();
      }
      if (mayReachServer(request.method(), request.url(), origin)) {
        return route.continue();
      }
      // A sign-out, a lead, an upload, a payment: answered here, so the probe changes nothing it can't undo.
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    // A new tab or window (a share, an outside link) is closed at once.
    context.on('page', (page) => {
      void page
        .opener()
        .then((opener) => (opener ? page.close() : undefined))
        .catch(() => undefined);
    });
    context.on('request', (request) => {
      if (writeTarget(request.method(), request.url())) recorder.pending++;
    });
    const settled = (request: { method(): string; url(): string }) => {
      if (writeTarget(request.method(), request.url())) {
        recorder.pending = Math.max(0, recorder.pending - 1);
      }
    };
    context.on('requestfinished', settled);
    context.on('requestfailed', settled);
    context.on('response', (response) => {
      const request = response.request();
      const target = writeTarget(request.method(), request.url());
      if (!target || response.status() < 400 || !request.url().startsWith(origin)) {
        return;
      }
      const at = { path: recorder.path, title: recorder.title, control: recorder.control };
      recorder.reads.push(
        response
          .text()
          .catch(() => '')
          .then((body) => {
            const message = serverMessage(body) || `HTTP ${response.status()}`;
            if (!isIntendedRefusal(response.status(), message, recorder.actionMessages)) {
              recorder.problems.push({
                ...at,
                kind: 'refused',
                target,
                status: response.status(),
                message,
              });
            }
            return undefined;
          }),
      );
    });
    return context;
  }

  /** One page: its forms, the buttons that open one, and one press of each kind of list action. False: not tried. */
  private async probePage(
    context: BrowserContext,
    origin: string,
    path: string,
    deadline: number,
    recorder: Recorder,
  ): Promise<boolean> {
    const page = await context.newPage();
    page.setDefaultTimeout(STEP_TIMEOUT_MS);
    // A confirm() before something happens is answered "no"; an alert is closed.
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    page.on('pageerror', (error) => {
      if (recorder.pressing && recorder.control) {
        recorder.problems.push({
          path: recorder.path,
          title: recorder.title,
          control: recorder.control,
          kind: 'error',
          message: error.message.split('\n')[0]!.slice(0, 240),
        });
      }
    });
    // Requests the screen is still waiting on. The live stream stays open for good, so "network idle" never comes
    // on an app page (it cost 4 s a load): the page is ready once everything else has answered for a moment.
    let loading = 0;
    let lastActivity = Date.now();
    page.on('request', (request) => {
      if (!lasting(request)) {
        loading++;
        lastActivity = Date.now();
      }
    });
    const done = (request: { url(): string; resourceType(): string }) => {
      if (!lasting(request)) {
        loading = Math.max(0, loading - 1);
        lastActivity = Date.now();
      }
    };
    page.on('requestfinished', done);
    page.on('requestfailed', done);
    const url = `${origin}${path}`;
    const open = async () => {
      recorder.control = null;
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
      await waitFor(() => loading === 0 && Date.now() - lastActivity >= SETTLE_MS, IDLE_TIMEOUT_MS);
    };
    try {
      await open();
      if (await page.evaluate<boolean>(SIGN_IN_SHOWING)) {
        return false;
      }
      const forms = (await this.forms(page)).slice(0, MAX_FORMS_PER_PAGE);
      const buttons = await page.evaluate<ScannedButton[]>(`(${SCAN_BUTTONS})(document)`);
      const { openers, actions } = planButtons(buttons);
      /** Back to the page as it opened when a press left it (another address, a dialog still open). */
      const fresh = async () => {
        const moved = new URL(page.url()).pathname !== new URL(url).pathname;
        const dialog = (await page.locator(OPEN_DIALOG).count()) > 0;
        if (moved || dialog) {
          await open();
        }
      };
      for (const form of forms) {
        if (Date.now() >= deadline) return true;
        await fresh();
        const now = await this.forms(page);
        const target = now.find((each) => each.position === form.position);
        if (target) {
          await this.sendForm(page, `[data-orng-probe-form="${target.index}"]`, null, recorder);
        }
      }
      for (const opener of openers) {
        if (Date.now() >= deadline) return true;
        await fresh();
        const before = new Set((await this.forms(page)).map((form) => form.index));
        const button = await this.findButton(page, opener.text);
        if (!button) continue;
        await this.press(page, button, controlText(opener.text), recorder, async () => {
          await page.waitForTimeout(500);
        });
        if (await page.evaluate<boolean>(MARK_DIALOG)) {
          await this.sendForm(page, '[data-orng-probe-root]', opener.text, recorder);
          continue;
        }
        const added = (await this.forms(page)).find((form) => !before.has(form.index));
        if (added) {
          await this.sendForm(
            page,
            `[data-orng-probe-form="${added.index}"]`,
            opener.text,
            recorder,
          );
        }
      }
      for (const action of actions) {
        if (Date.now() >= deadline) return true;
        await fresh();
        const button = await this.findButton(page, action.text, true);
        if (button) {
          await this.press(page, button, controlText(action.text), recorder);
        }
      }
      return true;
    } finally {
      recorder.control = null;
      recorder.pressing = false;
      await page.close().catch(() => undefined);
    }
  }

  /** The page's forms the probe may send: not signing in or up, not a search, with something to fill. */
  private async forms(page: Page): Promise<(ScannedForm & { position: number })[]> {
    const forms = await page.evaluate<ScannedForm[]>(`(${SCAN_FORMS})()`);
    return forms
      .filter((form) => !form.password && !form.signIn && !form.search && !isAuthForm(form.text))
      .map((form, position) => Object.assign(form, { position }));
  }

  /** A visible, enabled button with these words, outside forms when it's a list action (the first such). */
  private async findButton(page: Page, text: string, inItem = false): Promise<Locator | null> {
    const buttons = await page.evaluate<ScannedButton[]>(`(${SCAN_BUTTONS})(document)`);
    const wanted = controlText(text);
    const match = buttons.find(
      (button) =>
        controlText(button.text) === wanted &&
        !button.disabled &&
        !button.inForm &&
        (!inItem || button.inItem),
    );
    return match ? page.locator(`[data-orng-probe-b="${match.index}"]`) : null;
  }

  /** Fills every field under the element `selector` finds and sends it with its own button. */
  private async sendForm(
    page: Page,
    selector: string,
    openedBy: string | null,
    recorder: Recorder,
  ): Promise<void> {
    const root = `document.querySelector(${JSON.stringify(selector)})`;
    const found = await page
      .evaluate<{
        fields: ScannedField[];
        buttons: ScannedButton[];
        text: string;
        form: boolean;
      } | null>(
        `(() => { const root = ${root}; if (!root) return null; return { fields: (${SCAN_FIELDS})(root), buttons: (${SCAN_BUTTONS})(root), text: (root.innerText || '').slice(0, 300), form: root.tagName === 'FORM' }; })()`,
      )
      .catch(() => null);
    if (
      !found ||
      found.fields.some((field) => field.type === 'password') ||
      isAuthForm(found.text)
    ) {
      return;
    }
    const { fields, buttons } = found;
    const aria = new Map(fields.map((field) => [field.key, field.aria]));
    for (const fill of planFills(fields)) {
      const fieldSelector = `[data-orng-probe-f="${fill.key}"]`;
      const field = page.locator(fieldSelector);
      try {
        if (fill.action === 'fill') {
          await field
            .fill(fill.value, { timeout: STEP_TIMEOUT_MS })
            .catch(() =>
              page.evaluate(
                `(${SET_VALUE})(document.querySelector(${JSON.stringify(fieldSelector)}), ${JSON.stringify(fill.value)})`,
              ),
            );
        } else if (fill.action === 'select') {
          await field.selectOption(fill.value, { timeout: STEP_TIMEOUT_MS });
        } else if (fill.action === 'check') {
          await (aria.get(fill.key)
            ? field.click({ timeout: STEP_TIMEOUT_MS })
            : field
                .check({ timeout: STEP_TIMEOUT_MS })
                .catch(() => field.click({ timeout: STEP_TIMEOUT_MS })));
        } else if (fill.action === 'pick') {
          await field.click({ timeout: STEP_TIMEOUT_MS });
          await page
            .locator('[role="option"]:not([aria-disabled="true"]):not([data-disabled]):visible')
            .first()
            .click({ timeout: STEP_TIMEOUT_MS })
            .catch(() => page.keyboard.press('Escape'));
        }
      } catch {
        // A field that can't be filled stays as it is; the form may still send.
      }
    }
    const submit =
      buttons.find((button) => button.type === 'submit' && !isDestructive(button.text)) ??
      (found.form
        ? buttons.find(
            (button) =>
              button.tag === 'button' && button.type === '' && !isDestructive(button.text),
          )
        : undefined) ??
      submitButton(buttons);
    const control = controlText(submit?.text || openedBy || 'the form');
    if (!submit) {
      if (found.form) {
        await this.press(page, null, control, recorder, async () => {
          await page.evaluate(`${root}?.requestSubmit()`);
        });
      }
      return;
    }
    const locator = page.locator(`[data-orng-probe-b="${submit.index}"]`);
    // A button that waits for its fields to update is given a moment.
    if (!(await locator.isEnabled().catch(() => false))) {
      await page.waitForTimeout(300);
      if (!(await locator.isEnabled().catch(() => false))) return;
    }
    await this.press(page, locator, control, recorder);
  }

  /** One press (or `act`), then the time its saves need to answer. */
  private async press(
    page: Page,
    button: Locator | null,
    control: string,
    recorder: Recorder,
    act?: () => Promise<void>,
  ): Promise<void> {
    recorder.control = control;
    recorder.pressing = true;
    recorder.pressed++;
    const started = Date.now();
    try {
      if (button) {
        await button.click({ timeout: STEP_TIMEOUT_MS });
      }
      await act?.();
    } catch {
      // A press that didn't happen (covered, gone) is no finding.
    }
    await waitFor(() => Date.now() - started >= QUIET_MS && recorder.pending === 0, WRITE_WAIT_MS);
    // Errors from the press arrive with or just after its answer.
    await page.waitForTimeout(100).catch(() => undefined);
    recorder.pressing = false;
  }

  /** Every preview record as it is now, or null when there are too many to put back. */
  private async snapshot(siteProjectId: string): Promise<Snapshot | null> {
    // SHARED-DATA-PLAN SD4: the preview data is the data home's when the project uses another's.
    const projectId = await this.db.dataProjectId(siteProjectId);
    return this.db.withAppScope(projectId, 'preview', async (scope) => {
      const [{ at, n }] = await scope.manager.query<[{ at: Date; n: string }]>(
        `SELECT now() AS at, count(*)::text AS n FROM app_records WHERE "projectId"=$1 AND env='preview'`,
        [projectId],
      );
      if (Number(n) > MAX_SNAPSHOT_ROWS) {
        return null;
      }
      const rows = await scope.manager.query<SnapshotRow[]>(
        `SELECT id, collection, data, slug, position, stock, sample, "createdBy", "createdAt", "updatedAt", "deletedAt" FROM app_records WHERE "projectId"=$1 AND env='preview'`,
        [projectId],
      );
      return { at, rows: new Map(rows.map((row) => [row.id, row])) };
    });
  }

  /**
   * Puts the preview's records back as the snapshot had them: rows the probe added are removed for good, rows it
   * changed or deleted get their old values. A change event for each tells an open preview to read them again.
   */
  private async restore(siteProjectId: string, snapshot: Snapshot): Promise<void> {
    const projectId = await this.db.dataProjectId(siteProjectId);
    const changed = await this.db.withAppScope(projectId, 'preview', async (scope) => {
      // Writes take this lock too (RuntimeDataService.transaction): none can land halfway through the undo.
      await scope.manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [
        `${projectId}:preview`,
      ]);
      const touched = await scope.manager.query<SnapshotRow[]>(
        `SELECT id, collection, data, stock, "createdBy", "createdAt", "updatedAt" FROM app_records WHERE "projectId"=$1 AND env='preview' AND ("updatedAt" >= $2 OR "createdAt" >= $2 OR "deletedAt" >= $2)`,
        [projectId, snapshot.at],
      );
      const added = touched.filter((row) => !snapshot.rows.has(row.id));
      if (added.length > 0) {
        await scope.manager.query(
          `DELETE FROM app_records WHERE "projectId"=$1 AND env='preview' AND id = ANY($2::uuid[])`,
          [projectId, added.map((row) => row.id)],
        );
      }
      for (const row of touched) {
        const old = snapshot.rows.get(row.id);
        if (old) {
          await scope.manager.query(
            `UPDATE app_records SET data=$3::jsonb, slug=$4, position=$5, stock=$6, sample=$7, "updatedAt"=$8, "deletedAt"=$9 WHERE "projectId"=$1 AND env='preview' AND id=$2`,
            [
              projectId,
              row.id,
              JSON.stringify(old.data),
              old.slug,
              old.position,
              old.stock,
              old.sample,
              old.updatedAt,
              old.deletedAt,
            ],
          );
        }
        const now = old ?? row;
        await appendRecordEvent(scope, row.collection, old ? 'update' : 'delete', {
          id: row.id,
          data: now.data,
          stock: now.stock,
          createdAt: now.createdAt,
          updatedAt: now.updatedAt,
          createdBy: now.createdBy,
        });
      }
      return touched.length;
    });
    if (changed > 0) {
      await this.redis.publish(`app-events:${projectId}:preview`, 'changed').catch(() => undefined);
    }
  }
}

/** The pages' titles from site.json, for the owner's words. */
function pageTitles(siteJson: string | undefined): Map<string, string> {
  try {
    const manifest = JSON.parse(siteJson ?? '{}') as Partial<SiteManifest>;
    return new Map(
      (manifest.pages ?? []).flatMap((page) =>
        typeof page.path === 'string' && typeof page.title === 'string'
          ? [[page.path, page.navLabel ?? page.title] as const]
          : [],
      ),
    );
  } catch {
    return new Map();
  }
}

/**
 * One line per problem, the server's refusals first; an error thrown by the same press that a refusal explains (the
 * kit throws the server's message) isn't said twice.
 */
function cleanProblems(problems: readonly ProbeProblem[]): ProbeProblem[] {
  const refused = problems.filter((problem) => problem.kind === 'refused');
  const errors = problems.filter(
    (problem) =>
      problem.kind === 'error' &&
      !refused.some(
        (each) =>
          each.path === problem.path &&
          each.control === problem.control &&
          (problem.message.includes(each.message) || each.message.includes(problem.message)),
      ),
  );
  const seen = new Set<string>();
  return [...refused, ...errors]
    .filter((problem) => {
      const key = problemKey(problem);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, PROBE_MAX_PROBLEMS);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(done: () => boolean, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!done() && Date.now() < until) {
    await sleep(50);
  }
}
