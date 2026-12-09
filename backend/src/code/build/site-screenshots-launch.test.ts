import type { Browser } from 'playwright';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAUNCH_RETRY_MS, SiteScreenshotService } from './site-screenshots';

/** The service with a stand-in for Chromium: each start fails or gives a browser, as told. */
class Harness extends SiteScreenshotService {
  readonly starts = vi.fn<() => Promise<Browser>>();
  readonly onDisconnect: (() => void)[] = [];

  protected override startBrowser(): Promise<Browser> {
    return this.starts();
  }

  use(): Promise<Browser | null> {
    return this.launch();
  }

  fakeBrowser(): Browser {
    return {
      on: (event: string, handler: () => void) => {
        if (event === 'disconnected') this.onDisconnect.push(handler);
      },
    } as unknown as Browser;
  }
}

describe('starting Chromium for screenshots', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tries again a minute after a failed start, not on every use, and keeps a browser that started', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T20:00:00Z'));
    const service = new Harness();
    service.starts.mockRejectedValueOnce(new Error("Executable doesn't exist"));
    expect(await service.use()).toBeNull();

    // Within the minute: no slow start, no new warning.
    vi.setSystemTime(Date.now() + LAUNCH_RETRY_MS - 1_000);
    expect(await service.use()).toBeNull();
    expect(service.starts).toHaveBeenCalledOnce();

    // Chromium installed since: the next use after the minute starts it.
    vi.setSystemTime(Date.now() + 2_000);
    const browser = service.fakeBrowser();
    service.starts.mockResolvedValueOnce(browser);
    expect(await service.use()).toBe(browser);
    expect(await service.use()).toBe(browser);
    expect(service.starts).toHaveBeenCalledTimes(2);
  });

  it('starts a fresh browser after the last one crashed or closed', async () => {
    const service = new Harness();
    const first = service.fakeBrowser();
    const second = service.fakeBrowser();
    service.starts.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    expect(await service.use()).toBe(first);
    for (const handler of service.onDisconnect) handler();
    expect(await service.use()).toBe(second);
  });

  it('shares one start between uses that ask at once', async () => {
    const service = new Harness();
    const browser = service.fakeBrowser();
    service.starts.mockResolvedValueOnce(browser);
    const [a, b] = await Promise.all([service.use(), service.use()]);
    expect([a, b]).toEqual([browser, browser]);
    expect(service.starts).toHaveBeenCalledOnce();
  });
});
