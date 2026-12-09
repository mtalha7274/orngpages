import { readManifest } from '../../src/code/tools/site-edits';
import { type Browser, chromium } from 'playwright';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CodeStoreService } from '../../src/code/code-store.service';
import { ENTITIES } from '../../src/database/entities';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { closeResetStateConnection, resetState } from './reset';
import { createTestApp, type TestApp } from '../test-app';
import { browserRan } from '../require-browser';

/** Every interactive component, used the way shadcn/ui's docs use them. */
const DEMO = `import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '../components/ui/sheet';
import { Switch } from '../components/ui/switch';
import { Checkbox } from '../components/ui/checkbox';
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from '../components/ui/carousel';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../components/ui/tooltip';

export default function Demo() {
  return (
    <main data-section-id="demo" className="container space-y-8 py-10">
      <Tabs defaultValue="first">
        <TabsList>
          <TabsTrigger value="first">First</TabsTrigger>
          <TabsTrigger value="second">Second</TabsTrigger>
        </TabsList>
        <TabsContent value="second" className="grid gap-2">Second panel</TabsContent>
        <TabsContent value="first" className="grid gap-2">First panel</TabsContent>
      </Tabs>
      <Dialog>
        <DialogTrigger asChild>
          <Button>Open dialog</Button>
        </DialogTrigger>
        <DialogContent className="flex">
          <DialogHeader>
            <DialogTitle>Book a visit</DialogTitle>
            <DialogDescription>We call you back the same day.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="outline">Menu</Button>
        </SheetTrigger>
        <SheetContent side="left">
          <SheetTitle>Pages</SheetTitle>
        </SheetContent>
      </Sheet>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost">Options</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Select name="size">
        <SelectTrigger id="size" className="w-48">
          <SelectValue placeholder="Pick a size" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="small">Small</SelectItem>
          <SelectItem value="large">Large</SelectItem>
        </SelectContent>
      </Select>
      <Checkbox name="terms" aria-label="Terms" />
      <Switch name="news" aria-label="News" />
      <Carousel>
        <CarouselContent>
          <CarouselItem className="md:basis-1/2">Slide one</CarouselItem>
          <CarouselItem className="md:basis-1/2">Slide two</CarouselItem>
        </CarouselContent>
        <CarouselPrevious />
        <CarouselNext />
      </Carousel>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger>Hover me</TooltipTrigger>
          <TooltipContent>Twelve years in business</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </main>
  );
}
`;

/** BUILDER-QUALITY-PLAN BQ3.3 / BQ8.1: the interactive components build, and work on a static page with no script. */
describe('interactive UI components', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let browser: Browser | null = null;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    browser = await chromium.launch().catch(() => null);
  });

  afterAll(async () => {
    await browser?.close();
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('opens, switches and closes on the static page', async () => {
    const store = testApp.app.get(CodeStoreService);
    const user = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({
      userId: user.id,
      firstBuildCompletedAt: null,
    });
    for (const [order, type] of (['navbar', 'hero', 'footer'] as const).entries()) {
      // eslint-disable-next-line no-await-in-loop -- order matters
      await sectionFactory(dataSource)({ projectId: project.id, type, order });
    }
    await store.ensureCode(project.id);
    const files = await store.readFiles(project.id);
    const manifest = readManifest(files);
    const saved = await store.applyEdits(
      project.id,
      user.id,
      [
        { kind: 'write', path: 'src/pages/Demo.tsx', content: DEMO },
        {
          kind: 'write',
          path: 'site.json',
          content: JSON.stringify({
            ...manifest,
            pages: [
              ...manifest.pages,
              { path: '/demo', file: 'src/pages/Demo.tsx', title: 'Demo' },
            ],
          }),
        },
      ],
      { source: 'AI', summary: 'Demo page' },
    );
    expect(saved).toMatchObject({ ok: true });
    const build = await store.buildCurrent(project.id, 'static');
    expect(build.ok).toBe(true);
    if (!browserRan(browser, 'interactive UI components')) return;

    const page = await browser.newPage({ viewport: { width: 1024, height: 900 } });
    // The static page as published: its HTML and CSS, and no script at all.
    await page.setContent(
      `<!doctype html><html><head><style>${build.css}</style></head><body>${build.pages['/demo']}</body></html>`,
    );
    const shown = (text: string) => page.getByText(text, { exact: true }).isVisible();

    // BQ11.6: the panels are written in the other order and still match their triggers.
    expect([await shown('First panel'), await shown('Second panel')]).toEqual([true, false]);
    await page.getByText('Second', { exact: true }).click();
    expect([await shown('First panel'), await shown('Second panel')]).toEqual([false, true]);
    // BQ11.8 keyboard pass: arrow keys move between tabs (they're radios).
    await page.keyboard.press('ArrowLeft');
    expect([await shown('First panel'), await shown('Second panel')]).toEqual([true, false]);

    expect(await shown('Book a visit')).toBe(false);
    await page.getByRole('button', { name: 'Open dialog' }).click();
    expect(await shown('Book a visit')).toBe(true);
    await page.keyboard.press('Escape');
    expect(await shown('Book a visit')).toBe(false);
    // Keyboard: Enter opens it, Tab moves into it, Escape closes it. BQ11.4: it says it's a dialog, not a modal one.
    await page.getByRole('button', { name: 'Open dialog' }).focus();
    await page.keyboard.press('Enter');
    expect(await shown('Book a visit')).toBe(true);
    await page.keyboard.press('Tab');
    expect(
      // A string: the backend's TypeScript has no DOM types.
      await page.evaluate<boolean>(
        "Boolean(document.activeElement?.closest('[data-slot=dialog-content]'))",
      ),
    ).toBe(true);
    expect(await page.locator('[aria-modal]').count()).toBe(0);
    await page.keyboard.press('Escape');
    expect(await shown('Book a visit')).toBe(false);

    await page.getByRole('button', { name: 'Menu' }).click();
    expect(await shown('Pages')).toBe(true);
    await page.keyboard.press('Escape');

    // BQ11.5: plain buttons reached with Tab, not ARIA menu items that promise arrow keys.
    expect(await page.locator('[role=menu], [role=menuitem]').count()).toBe(0);
    await page.getByRole('button', { name: 'Options' }).focus();
    await page.keyboard.press('Enter');
    expect(await shown('Rename')).toBe(true);
    await page.keyboard.press('Tab');
    expect(await page.evaluate<string>('document.activeElement?.textContent')).toBe('Rename');
    await page.keyboard.press('Enter');
    expect(await shown('Rename')).toBe(false);

    expect(await page.locator('select[name=size] option').allTextContents()).toEqual([
      'Pick a size',
      'Small',
      'Large',
    ]);
    // Swipe or scroll only on a static page: the arrows need the page's script.
    expect(await page.getByText('Slide two').count()).toBe(1);
    expect(await page.getByRole('button', { name: 'Next' }).count()).toBe(0);
    await page.getByRole('switch', { name: 'News' }).check();
    expect(await page.getByRole('switch', { name: 'News' }).isChecked()).toBe(true);
    await page.close();
  }, 120_000);
});
