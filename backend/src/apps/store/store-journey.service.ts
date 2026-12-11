import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { DataSource } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import { previewUrlForId } from '../../preview/preview-token';

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const STEP_TIMEOUT_MS = 8_000;
/** The whole journey, both screens; a slow preview is skipped rather than holding the run. */
const JOURNEY_TIMEOUT_MS = 75_000;
const PRODUCT_LINK = 'main a[href^="/shop/"]';
/** Checkout can't go further here, and that isn't the build's to fix: ordering paused (no plan yet, or by the owner),
 * or a site not published yet (the store's API answers only on a published site). */
const STOPPED_RE = /ordering is paused|works once this site is published/i;

/** The preview couldn't be opened at all (not served here, or down): nothing was tried, so nothing is reported. */
class PreviewUnreachable extends Error {}

/**
 * PROTOTYPE-QUALITY-PLAN PQ2.1/PQ2.3: a buyer's way through the store, run by code in the real preview (the model
 * doesn't write it): the shop shows its products, a product page adds to the cart, the header's cart opens it, and
 * checkout offers the ways to pay with a Place order button. Desktop goes through the header's cart panel, the phone
 * through the cart and checkout pages, and the phone also fails on sideways scrolling and on checkout fields that
 * make iPhones zoom. The computer then places a test order in the preview and must land on the order page (PQ2.5). A
 * store that can't take orders here (paused: no plan yet, or by the owner) passes once the cart opens and the checkout
 * page renders, since that isn't the build's to fix.
 *
 * Problems are sentences the AI acts on. Null without a browser, so the run is never held by a missing Chromium.
 */
@Injectable()
export class StoreJourneyService {
  private readonly logger = new Logger(StoreJourneyService.name);

  constructor(
    private readonly config: AppConfigService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  async run(projectId: string, expectedProducts: number): Promise<string[] | null> {
    let browser: Browser;
    try {
      browser = await chromium.launch();
    } catch (error) {
      this.logger.warn(`store_journey.no_browser ${String(error).slice(0, 200)}`);
      return null;
    }
    const origin = new URL((await previewUrlForId(this.config, this.db, projectId)).url).origin;
    const started = Date.now();
    try {
      const journeys = Promise.all([
        this.journey(browser, origin, 'desktop', expectedProducts),
        this.journey(browser, origin, 'phone', expectedProducts),
      ]);
      const timeout = new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), JOURNEY_TIMEOUT_MS).unref();
      });
      const result = await Promise.race([journeys, timeout]).catch((error: unknown) => {
        if (error instanceof PreviewUnreachable) {
          this.logger.warn(`store_journey.unreachable projectId=${projectId} ${error.message}`);
          return null;
        }
        throw error;
      });
      if (!result) {
        this.logger.warn(`store_journey.skipped projectId=${projectId}`);
        return null;
      }
      const problems = [...new Set(result.flat())];
      this.logger.log(
        `store_journey projectId=${projectId} ms=${Date.now() - started} problems=${problems.length}`,
      );
      return problems;
    } finally {
      await browser.close();
    }
  }

  private async journey(
    browser: Browser,
    origin: string,
    screen: 'desktop' | 'phone',
    expectedProducts: number,
  ): Promise<string[]> {
    const phone = screen === 'phone';
    const context: BrowserContext = await browser.newContext({
      viewport: phone ? PHONE : DESKTOP,
      reducedMotion: 'reduce',
      ...(phone ? { isMobile: true, hasTouch: true } : {}),
    });
    const page = await context.newPage();
    page.setDefaultTimeout(STEP_TIMEOUT_MS);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const on = phone ? 'On a phone' : 'On a computer';
    const problems: string[] = [];
    const where = () => new URL(page.url() === 'about:blank' ? origin : page.url()).pathname;
    const shows = () =>
      page
        .locator('body')
        .innerText({ timeout: 1_000 })
        .then((text) => text.replaceAll(/\s+/g, ' ').trim().slice(0, 400))
        .catch(() => '');
    const fail = async (what: string) => {
      problems.push(
        `${on}, ${what} (the buyer was on ${where()}, which showed: "${await shows()}").`,
      );
    };
    try {
      // 1. The shop shows its products. A preview that doesn't answer is skipped, never reported as the build's fault.
      const opened = await page
        .goto(`${origin}/shop`, { waitUntil: 'load', timeout: 15_000 })
        .catch((error: unknown) => {
          throw new PreviewUnreachable(String(error).split('\n')[0]!.slice(0, 160));
        });
      if (!opened?.ok()) {
        throw new PreviewUnreachable(`status ${opened?.status() ?? 'none'}`);
      }
      await page
        .locator(PRODUCT_LINK)
        .first()
        .waitFor({ state: 'visible' })
        .catch(() => undefined);
      const shown = await page.locator(PRODUCT_LINK).count();
      if (shown === 0) {
        await fail('the shop page shows no products to open');
        return problems;
      }
      const wanted = Math.min(expectedProducts, 12);
      if (shown < wanted) {
        await fail(
          `the shop page shows ${shown} products but the shop has ${expectedProducts}: show every active product`,
        );
      }
      // BUILDER-ENHANCEMENTS EN1: every card adds to the cart in one tap (or opens its options).
      if ((await page.locator('main .store-card-add').count()) === 0) {
        await fail(
          'the product cards have no Add to cart: put <AddToCart product={product} /> in ProductCard, under its link',
        );
      }
      if (phone) {
        problems.push(...(await sidewaysProblems(page, '/shop')));
      }

      // 2. A product page adds to the cart.
      await page.locator(PRODUCT_LINK).first().click();
      await page.waitForURL(/\/shop\/[^/]+/, { timeout: STEP_TIMEOUT_MS }).catch(() => undefined);
      const add = page.locator('button.store-add').first();
      if (!(await add.isVisible().catch(() => false))) {
        await add.waitFor({ state: 'visible' }).catch(() => undefined);
      }
      if (!(await add.isVisible().catch(() => false))) {
        await fail(
          'the product page has no Add to cart button: render <ProductOptions product={product} /> on the product page',
        );
        return problems;
      }
      if (phone) {
        problems.push(...(await sidewaysProblems(page, where())));
      }
      // The header's cart, looked for before adding: Add to cart opens its panel over the header.
      const cart = page.locator('a.cart-button').first();
      if (!(await cart.isVisible().catch(() => false))) {
        await fail('the header has no visible cart button: keep <CartButton /> in the header');
        return problems;
      }
      await add.click();

      // 3. The header's cart opens the cart, and checkout is one step away.
      if (phone) {
        const box = await cart.boundingBox();
        if (box && (box.width < 40 || box.height < 40)) {
          problems.push(
            `${on}, the header's cart button is ${Math.round(box.width)}×${Math.round(box.height)}px: make it at least 44px to tap.`,
          );
        }
        // The phone takes the pages: the cart page, then the checkout page.
        await page.goto(`${origin}/cart`, { waitUntil: 'load', timeout: 15_000 });
        const checkout = page.locator('.store-checkout-link').first();
        await checkout.waitFor({ state: 'visible' }).catch(() => undefined);
        if (await this.stopped(page)) {
          // The checkout page itself must still render the checkout.
          await page.goto(`${origin}/checkout`, { waitUntil: 'load', timeout: 15_000 });
          const rendered = page.locator('form button[type="submit"], .store-problem').first();
          await rendered.waitFor({ state: 'visible' }).catch(() => undefined);
          if (!(await rendered.isVisible().catch(() => false))) {
            await fail('the checkout page shows no checkout: render <Checkout /> on it');
          }
          return problems;
        }
        if (!(await checkout.isVisible().catch(() => false))) {
          await fail('the cart page has no Checkout button: render <Cart /> on the cart page');
          return problems;
        }
        problems.push(...(await sidewaysProblems(page, '/cart')));
        await checkout.click();
        await page.waitForURL(/\/checkout/, { timeout: STEP_TIMEOUT_MS }).catch(() => undefined);
      } else {
        // Add to cart opened the panel already; otherwise the header's cart opens it.
        const drawer = page.locator('dialog.cart-drawer');
        await drawer.waitFor({ state: 'visible', timeout: 1_500 }).catch(() => undefined);
        if (!(await drawer.isVisible().catch(() => false))) {
          await cart.click();
          await drawer.waitFor({ state: 'visible' }).catch(() => undefined);
        }
        if (!(await drawer.isVisible().catch(() => false))) {
          await fail("the header's cart button doesn't open the cart");
          return problems;
        }
        const checkout = drawer.locator('.store-checkout-link').first();
        await checkout.waitFor({ state: 'visible' }).catch(() => undefined);
        if (await this.stopped(page)) {
          return problems;
        }
        if (!(await checkout.isVisible().catch(() => false))) {
          await fail('the cart has no Checkout button');
          return problems;
        }
        await checkout.click();
      }

      // 4. Checkout offers a way to pay and Place order.
      const checkoutOpened = Date.now();
      const submit = page.locator('form button[type="submit"]').first();
      await submit.waitFor({ state: 'visible' }).catch(() => undefined);
      if (await this.stopped(page)) {
        return problems;
      }
      if (!(await submit.isVisible().catch(() => false))) {
        await fail('checkout has no Place order button: render <Checkout /> on the checkout page');
        return problems;
      }
      // 5. PQ2.5: the computer places a test order (preview orders take no stock, email nobody and are never charged;
      // the owner sees them under Preview) and the buyer lands on the order page. One order per journey, so the phone
      // stops at Place order.
      if (!phone) {
        const placed = await this.placeTestOrder(page, checkoutOpened);
        if (placed) {
          await fail(placed);
        }
      }
      if (phone) {
        problems.push(...(await sidewaysProblems(page, '/checkout')));
        const small = await page.evaluate<number>(
          `[...document.querySelectorAll('form input:not([type=radio]):not([type=checkbox]):not([type=hidden]), form textarea, form select')].filter((el) => el.offsetParent !== null && parseFloat(getComputedStyle(el).fontSize) < 16).length`,
        );
        if (small > 0) {
          problems.push(
            `${on}, ${small} checkout ${small === 1 ? 'field has' : 'fields have'} text under 16px, so iPhones zoom in while the buyer types: give inputs a 16px font.`,
          );
        }
      }
    } catch (error) {
      if (error instanceof PreviewUnreachable) {
        throw error;
      }
      await fail(`the journey broke: ${String(error).split('\n')[0]!.slice(0, 160)}`);
    } finally {
      for (const message of [...new Set(errors)].slice(0, 2)) {
        problems.push(`${on}, the store raised an error in the browser: ${message.slice(0, 200)}`);
      }
      await context.close();
    }
    return problems;
  }

  /** Fills checkout as a buyer and places the order. A sentence for the AI when it doesn't reach the order page. */
  private async placeTestOrder(page: Page, checkoutOpened: number): Promise<string | null> {
    const form = page.locator('form:has(button[type="submit"])').first();
    const pickup = form.locator('input[name="fulfilment"][value="PICKUP"]');
    if (await pickup.isVisible().catch(() => false)) {
      await pickup.check();
    }
    const fields: [string, string][] = [
      ['name', 'Test Buyer'],
      ['email', `journey-${Date.now()}@example.com`],
      ['tel', '5550100'],
      ['address-line1', '1 Test Street'],
      ['address-level2', 'Testville'],
      ['address-level1', 'Test'],
      ['postal-code', '10001'],
    ];
    for (const [autocomplete, value] of fields) {
      const input = form.locator(`input[autocomplete="${autocomplete}"]`).first();
      // eslint-disable-next-line no-await-in-loop -- one field after another, as a buyer types
      if (await input.isVisible().catch(() => false)) {
        // eslint-disable-next-line no-await-in-loop -- as above
        await input.fill(value);
      }
    }
    // The checkout's time trap answers orders sent within 3 s of opening it as if they were bots.
    const wait = checkoutOpened + 3_500 - Date.now();
    if (wait > 0) {
      await page.waitForTimeout(wait);
    }
    await form.locator('button[type="submit"]').first().click();
    const reached = await page
      .waitForURL(/\/order\?/, { timeout: STEP_TIMEOUT_MS })
      .then(() => true)
      .catch(() => false);
    if (!reached) {
      return 'placing a test order at checkout (pickup or the first way to get it, the first way to pay) did not open the order page';
    }
    const status = page.getByText(/Order #\s*\d+/).first();
    await status.waitFor({ state: 'visible' }).catch(() => undefined);
    return (await status.isVisible().catch(() => false))
      ? null
      : 'the order page shows nothing after a test order: render <OrderStatus /> on /order';
  }

  private async stopped(page: Page): Promise<boolean> {
    return STOPPED_RE.test(
      await page
        .locator('body')
        .innerText({ timeout: 1_000 })
        .catch(() => ''),
    );
  }
}

/** A phone page wider than the screen scrolls sideways: the buyer loses the edges. */
async function sidewaysProblems(page: Page, path: string): Promise<string[]> {
  const extra = await page.evaluate<number>(
    'document.documentElement.scrollWidth - window.innerWidth',
  );
  return extra > 1
    ? [
        `On a phone, ${path} scrolls sideways by ${extra}px: something on it is wider than the screen.`,
      ]
    : [];
}
