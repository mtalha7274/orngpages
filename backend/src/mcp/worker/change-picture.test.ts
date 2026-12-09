import type { ActivityStep, LogPicture } from '@repo/shared/mcp';
import { describe, expect, it, vi } from 'vitest';
import { ChangePictureRenderer, picturePath } from './change-picture';

const step = (over: Partial<ActivityStep>): ActivityStep => ({
  tool: 'write_file',
  label: 'Changed 1 file',
  at: '2026-12-06T10:00:00.000Z',
  ...over,
});

/** A real (tiny) PNG, so sharp can resize it. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

type Entry = { id: string; data: Record<string, unknown> } | null;

/** The renderer over stand-ins: the newest entry holds `data` (or there's none), and the build has two pages. */
function renderer(data: Record<string, unknown> | null) {
  const log = {
    latestActivity: vi.fn<() => Promise<Entry>>(() =>
      Promise.resolve(data ? { id: 'e1', data } : null),
    ),
    setPicture: vi.fn<
      (project: unknown, entry: string, picture: LogPicture) => Promise<LogPicture[]>
    >(() => Promise.resolve([{ versionId: 'old' } as LogPicture])),
  };
  const storage = {
    putObject: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
    deleteObject: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
    publicUrl: (key: string) => `https://assets.example/${key}`,
  };
  const code = {
    buildCurrent: vi.fn<() => Promise<unknown>>(() =>
      Promise.resolve({ ok: true, pages: { '/': '', '/pricing': '' } }),
    ),
  };
  const screenshots = {
    capture: vi.fn<(...args: unknown[]) => Promise<unknown>>(() =>
      Promise.resolve({ desktop: PNG, mobile: null }),
    ),
  };
  const service = new ChangePictureRenderer(
    code as never,
    screenshots as never,
    storage as never,
    log as never,
  );
  return { service, log, storage, screenshots };
}

const job = { projectId: 'p1', userId: 'u1', grantId: 'g1' };

describe("a card's picture (MCP-FIRST-PLAN MF11.7)", () => {
  it('shows the page that changed last, a new page first, else the home page', () => {
    const pages = new Set(['/', '/pricing', '/faq', '/post/:id']);
    expect(
      picturePath(
        [
          step({ changes: { pages: [{ path: '/pricing', title: 'Pricing' }] } }),
          step({ changes: { added: [{ path: '/faq', title: 'FAQ' }], theme: true } }),
          step({ changes: { theme: true } }),
        ],
        pages,
      ),
    ).toBe('/faq');
    // A page gone since, or one that needs a record id, can't be shown.
    expect(
      picturePath(
        [
          step({ changes: { pages: [{ path: '/gone', title: 'Gone' }] } }),
          step({ changes: { pages: [{ path: '/post/:id', title: 'Post' }] } }),
        ],
        pages,
      ),
    ).toBe('/');
  });

  it("renders the stretch's newest saved change, stores it and deletes the pictures no longer shown", async () => {
    const { service, log, storage, screenshots } = renderer({
      steps: [
        step({ versionId: 'v1', changes: { pages: [{ path: '/pricing', title: 'Pricing' }] } }),
        step({ tool: 'run_check', label: 'Checked' }),
      ],
    });
    const picture = await service.run(job);
    expect(picture).toMatchObject({
      path: '/pricing',
      versionId: 'v1',
      url: 'https://assets.example/assets/p1/_site/changes/v1.webp',
    });
    expect(screenshots.capture).toHaveBeenCalledWith(expect.anything(), '/pricing', {
      mobile: false,
    });
    expect(storage.putObject).toHaveBeenCalledWith(
      'assets',
      'assets/p1/_site/changes/v1.webp',
      expect.any(Buffer),
      'image/webp',
    );
    expect(log.setPicture).toHaveBeenCalledWith({ id: 'p1', userId: 'u1' }, 'e1', picture);
    expect(storage.deleteObject).toHaveBeenCalledWith('assets', 'assets/p1/_site/changes/old.webp');
  });

  it('does nothing without a saved change, or when the picture already shows it', async () => {
    for (const data of [
      null,
      { steps: [step({ tool: 'run_check', label: 'Checked' })] },
      { steps: [step({ versionId: 'v1' })], picture: { versionId: 'v1' } },
    ]) {
      const { service, screenshots } = renderer(data);
      // oxlint-disable-next-line no-await-in-loop -- each case on its own
      expect(await service.run(job)).toBeNull();
      expect(screenshots.capture).not.toHaveBeenCalled();
    }
  });
});
