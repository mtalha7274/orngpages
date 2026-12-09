import type { SectionRef } from '@repo/shared/agent';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { Composer, type ComposerSubmit } from './Composer';

/** CHAT-ATTACHMENTS-PLAN FA11.3: the composer's "+" menu, file chips, limits, paste-to-file and the draft. */

function renderComposer(overrides: Partial<React.ComponentProps<typeof Composer>> = {}) {
  const onSubmit = vi.fn<(input: ComposerSubmit) => void>();
  const onValueChange = vi.fn<(value: string) => void>();
  const props: React.ComponentProps<typeof Composer> = {
    working: false,
    budgetExceededUntil: null,
    sectionRefs: [],
    onRemoveSectionRef: vi.fn<(ref: SectionRef) => void>(),
    onSubmit,
    onStop: vi.fn<() => void>(),
    value: '',
    onValueChange,
    ...overrides,
  };
  const result = renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId" element={<Composer {...props} />} />
    </Routes>,
    { route: '/projects/project-1' },
  );
  const textInput = result.container.querySelector(
    '[data-testid="text-file-input"]',
  ) as HTMLInputElement;
  const attach = (...files: File[]) => fireEvent.change(textInput, { target: { files } });
  return { ...result, onSubmit, onValueChange, textInput, attach, props };
}

const textFile = (name: string, content: string | Uint8Array, type = '') =>
  new File([content as BlobPart], name, { type });

const chips = () => screen.queryAllByTestId('text-file-chip');

beforeAll(() => {
  // Radix menus measure their trigger; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('Composer: the "+" menu (FA1.1)', () => {
  it('opens Photos and Files, each with its own picker', async () => {
    const user = userEvent.setup();
    const { container } = renderComposer();
    const imageInput = container.querySelector('[data-testid="image-input"]') as HTMLInputElement;
    const textInput = container.querySelector(
      '[data-testid="text-file-input"]',
    ) as HTMLInputElement;
    expect(imageInput.accept).toBe('image/png,image/jpeg,image/webp');
    expect(textInput.accept).toContain('.md');
    const imageClick = vi.spyOn(imageInput, 'click').mockImplementation(() => undefined);
    const textClick = vi.spyOn(textInput, 'click').mockImplementation(() => undefined);

    await user.click(screen.getByRole('button', { name: 'Add images or files' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Up to 4')).toBeInTheDocument();
    expect(within(menu).getByText('Up to 3: .txt, .md, .csv, .json')).toBeInTheDocument();
    await user.click(within(menu).getByRole('menuitem', { name: /Files/ }));
    expect(textClick).toHaveBeenCalledOnce();

    // By keyboard: Enter opens on Photos, the arrows move, Enter picks.
    screen.getByRole('button', { name: 'Add images or files' }).focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu');
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}');
    expect(imageClick).toHaveBeenCalledOnce();
    expect(textClick).toHaveBeenCalledOnce();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    renderComposer();
    await user.click(screen.getByRole('button', { name: 'Add images or files' }));
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  });

  it('disables Files once three are attached', async () => {
    const user = userEvent.setup();
    const { attach } = renderComposer();
    attach(textFile('a.md', '# A'), textFile('b.txt', 'B'), textFile('c.csv', 'c,1'));
    await waitFor(() => expect(screen.getAllByText(/^(Markdown|Text|CSV) · /)).toHaveLength(3));

    await user.click(screen.getByRole('button', { name: 'Add images or files' }));
    const files = await screen.findByRole('menuitem', { name: /Files/ });
    expect(files).toHaveAttribute('data-disabled');
    expect(screen.getByRole('menuitem', { name: /Photos/ })).not.toHaveAttribute('data-disabled');
  });
});

describe('Composer: text files (FA1.2, FA1.4, FA1.5, FA2)', () => {
  it('shows a chip and sends the file with no text', async () => {
    const { attach, onSubmit } = renderComposer();
    attach(textFile('menu.md', '# Menu\n\nPasta 12\n', 'application/octet-stream'));

    expect(await screen.findByText('menu.md')).toBeInTheDocument();
    expect(screen.getByText('Markdown · 1 KB')).toBeInTheDocument();

    const send = screen.getByRole('button', { name: 'Send' });
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: '',
        textFiles: [
          { id: 'f1', name: 'menu.md', mediaType: 'text/markdown', text: '# Menu\n\nPasta 12\n' },
        ],
      }),
    );
    expect(chips()).toHaveLength(0);
  });

  it('turns unreadable files into error chips that are not sent', async () => {
    const { attach, onSubmit } = renderComposer({ value: 'Use these' });
    attach(
      textFile('photo.txt', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d])),
      textFile('empty.md', '   \n\n'),
      textFile('brochure.pdf', '%PDF-1.7', 'application/pdf'),
    );

    await waitFor(() => expect(screen.getAllByText('Not a text file')).toHaveLength(2));
    expect(await screen.findByText('Empty file')).toBeInTheDocument();
    // Announced for screen readers.
    expect(screen.getAllByRole('status').some((node) => /: /.test(node.textContent ?? ''))).toBe(
      true,
    );

    fireEvent.keyDown(screen.getByPlaceholderText('Describe a change…'), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ textFiles: [] }));
  });

  it('refuses a file over 200,000 characters', async () => {
    const { attach } = renderComposer();
    attach(textFile('huge.txt', 'a'.repeat(200_001)));
    expect(await screen.findByText('Too long: over 200,000 characters')).toBeInTheDocument();
  });

  it('keeps the first three files and says so for the rest', async () => {
    const { attach } = renderComposer();
    attach(
      textFile('1.txt', 'one'),
      textFile('2.txt', 'two'),
      textFile('3.txt', 'three'),
      textFile('4.txt', 'four'),
    );
    expect(await screen.findByText('Up to 3 files per message')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/^Text · /)).toHaveLength(3));
    expect(chips()).toHaveLength(4);
  });

  it('keeps the same file once', async () => {
    const { attach } = renderComposer();
    attach(textFile('notes.txt', 'Open 9 to 5'));
    await screen.findByText(/^Text · /);
    attach(textFile('notes.txt', 'Open 9 to 5'));
    await waitFor(() => expect(chips()).toHaveLength(1));
  });

  it('says a long file is read in parts', async () => {
    const { attach } = renderComposer();
    attach(textFile('brief.md', 'word '.repeat(6_000)));
    expect(await screen.findByText('Long file: the AI reads what it needs')).toBeInTheDocument();
  });

  it('warns about a secret key but still sends (FA8.2)', async () => {
    const { attach, onSubmit } = renderComposer();
    attach(textFile('env.txt', 'OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz123456'));
    expect(await screen.findByText('Looks like a secret key')).toBeInTheDocument();
    expect(
      screen.getByText(/env\.txt looks like a secret key: remove it before sending/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('removes a chip with its button, and the last one with Backspace (FA10.2)', async () => {
    const { attach } = renderComposer();
    attach(textFile('a.txt', 'A'), textFile('b.txt', 'B'));
    await waitFor(() => expect(screen.getAllByText(/^Text · /)).toHaveLength(2));

    await userEvent.click(screen.getByRole('button', { name: 'Remove a.txt, 1 KB' }));
    expect(screen.queryByText('a.txt')).not.toBeInTheDocument();

    fireEvent.keyDown(screen.getByPlaceholderText('Describe a change…'), { key: 'Backspace' });
    expect(chips()).toHaveLength(0);
  });
});

describe('Composer: paste (FA0.3, FA1.3)', () => {
  it('turns a long paste into a "Pasted text" file', async () => {
    const { onValueChange } = renderComposer();
    const long = 'Our story. '.repeat(500);
    fireEvent.paste(screen.getByPlaceholderText('Describe a change…'), {
      clipboardData: { files: [], getData: () => long },
    });

    expect(await screen.findByText('Pasted text.txt')).toBeInTheDocument();
    expect(await screen.findByText('Long paste added as a file')).toBeInTheDocument();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('leaves a short paste in the message', () => {
    renderComposer();
    fireEvent.paste(screen.getByPlaceholderText('Describe a change…'), {
      clipboardData: { files: [], getData: () => 'Open Sundays' },
    });
    expect(chips()).toHaveLength(0);
  });

  it('attaches a copied file', async () => {
    renderComposer();
    fireEvent.paste(screen.getByPlaceholderText('Describe a change…'), {
      clipboardData: { files: [textFile('prices.csv', 'item,price\ncut,30')], getData: () => '' },
    });
    expect(await screen.findByText('prices.csv')).toBeInTheDocument();
  });
});

describe('Composer: the draft keeps files (FA1.6)', () => {
  it('brings attached text files back after a reload', async () => {
    const first = renderComposer({ draftKey: 'chat-1' });
    first.attach(textFile('hours.md', '# Hours'));
    await screen.findByText(/^Markdown · /);
    first.unmount();

    renderComposer({ draftKey: 'chat-1' });
    expect(screen.getByText('hours.md')).toBeInTheDocument();
  });
});
