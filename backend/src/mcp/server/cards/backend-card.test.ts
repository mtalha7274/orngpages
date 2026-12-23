// @ts-expect-error -- its types bring their own `fetch` types, which clash with the backend's
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKEND_CARD_URI, backendCard, CARD_META } from '.';

const ORIGIN = 'https://app.example.test';
const PROJECT = '11111111-1111-4111-8111-111111111111';
const PAGE = `${ORIGIN}/projects/${PROJECT}/integrations/supabase`;
const CONNECT = `${ORIGIN}/connect/supabase?project=${PROJECT}`;
const NOT_CONNECTED = { status: 'not-connected', connectUrl: CONNECT, pageUrl: PAGE };
const STARTING = { status: 'starting', name: 'Pool Pros', pageUrl: PAGE };
const READY = {
  status: 'ready',
  name: 'Pool Pros',
  pageUrl: PAGE,
  tables: [
    { name: 'bookings', whoCan: { read: 'Only the person it belongs to' } },
    { name: 'jobs' },
  ],
  functions: [],
  signIn: { accounts: 3 },
  ownerSteps: [],
  waiting: [],
};

interface Message {
  id?: number;
  method: string;
  params: Record<string, unknown>;
}

const ALL = { openLinks: {}, serverTools: {}, message: { text: {} } };

/** The AI app around the card: a page with the card in a frame, answering over postMessage as MCP Apps says. */
class FakeApp {
  readonly sent: Message[] = [];
  private readonly dom = new JSDOM('<iframe></iframe>', {
    url: 'https://ai.example.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  private readonly frame = this.dom.window.document.querySelector('iframe')!.contentWindow!;
  /** What `get_backend` answers next, and whether the app agrees to open a page. */
  next: Record<string, unknown> | null = null;
  opens = true;

  constructor(
    private readonly can: Record<string, unknown> = ALL,
    private readonly context: Record<string, unknown> = {},
  ) {
    this.dom.window.addEventListener('message', (event: { data: unknown }) => {
      const message = event.data as Message;
      if (!message.method) return;
      this.sent.push(message);
      if (message.id !== undefined) this.post({ id: message.id, result: this.answer(message) });
    });
    this.document.write(backendCard(ORIGIN));
    this.document.close();
  }

  get document() {
    return this.frame.document;
  }

  private answer(message: Message) {
    switch (message.method) {
      case 'ui/initialize':
        return {
          protocolVersion: '2026-01-26',
          hostInfo: { name: 'Test', version: '1' },
          hostCapabilities: this.can,
          hostContext: this.context,
        };
      case 'ui/open-link':
        return { isError: !this.opens };
      case 'tools/call':
        return this.next ? { content: [], structuredContent: this.next } : { isError: true };
      default:
        return {};
    }
  }

  private post(message: object) {
    // jsdom's postMessage leaves out who sent it; the card listens to its own app only.
    this.frame.dispatchEvent(
      new (this.frame as unknown as { MessageEvent: typeof MessageEvent }).MessageEvent('message', {
        data: { jsonrpc: '2.0', ...message },
        source: this.dom.window as never,
      }),
    );
  }

  async shows(result: Record<string, unknown>) {
    await vi.waitUntil(() => this.methods().includes('ui/notifications/initialized'));
    this.post({
      method: 'ui/notifications/tool-input',
      params: { arguments: { projectId: PROJECT } },
    });
    this.post({
      method: 'ui/notifications/tool-result',
      params: { content: [], structuredContent: result },
    });
    return this;
  }

  methods = () => this.sent.map((message) => message.method);
  text = () => this.document.querySelector('main')!.textContent;
  press(words: string) {
    const found = [...this.document.querySelectorAll<HTMLElement>('a, button')].find(
      (node) => node.textContent === words,
    );
    if (!found) throw new Error(`No “${words}” on the card`);
    found.click();
  }
  /** Back from the page that opened. */
  comeBack() {
    this.document.dispatchEvent(
      new (this.frame as unknown as { Event: typeof Event }).Event('visibilitychange'),
    );
  }
  close() {
    this.dom.window.close();
  }
}

/** EXTERNAL-BACKEND-PLAN EB5.2: the card in the chat, inside an app that speaks MCP Apps. */
describe('the backend card', () => {
  let app: FakeApp;
  afterEach(() => app.close());

  it('connects from the chat: the button opens our page, and the card goes on by itself', async () => {
    app = await new FakeApp().shows(NOT_CONNECTED);
    expect(app.text()).toContain('Connect Supabase');
    app.press('Connect Supabase');
    await vi.waitFor(() =>
      expect(app.sent.at(-1)).toMatchObject({ method: 'ui/open-link', params: { url: CONNECT } }),
    );
    expect(app.text()).toContain('Finish on the page that opened');

    app.next = STARTING;
    app.comeBack();
    await vi.waitFor(() => expect(app.text()).toContain('preparing your project'));
    app.next = READY;
    app.comeBack();
    await vi.waitFor(() => expect(app.text()).toContain('2 tables, 3 accounts.'));
    expect(app.sent.filter((message) => message.method === 'tools/call')).toMatchObject([
      { params: { name: 'get_backend', arguments: { projectId: PROJECT } } },
      { params: { name: 'get_backend', arguments: { projectId: PROJECT } } },
    ]);

    app.press('Continue');
    await vi.waitFor(() =>
      expect(app.sent.at(-1)).toMatchObject({
        method: 'ui/message',
        params: { role: 'user', content: [{ type: 'text', text: 'My backend is connected.' }] },
      }),
    );
    await vi.waitFor(() => expect(app.text()).not.toContain('Continue'));
  });

  it('sends the owner back to their AI once the account is approved (EB6.12)', async () => {
    app = await new FakeApp().shows(NOT_CONNECTED);
    app.press('Connect Supabase');
    await vi.waitFor(() => expect(app.text()).toContain('Finish on the page that opened'));
    app.next = { ...NOT_CONNECTED, approved: true };
    app.comeBack();
    await vi.waitFor(() => expect(app.text()).toContain('Your AI sets up the rest'));
    app.press('Continue');
    const words = 'My Supabase account is connected. Set up the backend.';
    await vi.waitFor(() =>
      expect(app.sent.at(-1)).toMatchObject({
        params: { content: [{ type: 'text', text: words }] },
      }),
    );
  });

  it('shows what waits for the owner first, and who can read what', async () => {
    app = await new FakeApp().shows({
      ...READY,
      waiting: [{ changeId: 'c', title: 'Delete the table old_bookings', why: [] }],
      ownerSteps: [
        { key: 'a', title: 'Add your Twilio key', done: false },
        { key: 'b', title: 'Open an account', done: true },
      ],
    });
    expect(app.text()).toContain('Delete the table old_bookings');
    expect(app.text()).toContain('Add your Twilio key');
    expect(app.text()).not.toContain('Open an account');
    expect(app.text()).toContain('bookingsOnly the person it belongs to');
    app.press('Look at it');
    await vi.waitFor(() => expect(app.sent.at(-1)).toMatchObject({ params: { url: PAGE } }));
    // An old chat's card asks for nothing by itself, and has no news for the AI.
    expect(app.methods()).not.toContain('tools/call');
    expect(app.text()).not.toContain('Continue');
  });

  it('works in an app that only shows it: plain links, and the words to say', async () => {
    app = await new FakeApp({}).shows(STARTING);
    expect(app.text()).not.toContain('Check again');
    const link = app.document.querySelector('a')!;
    expect([link.href, link.target]).toEqual([PAGE, '_blank']);
    await app.shows(READY);
    expect(app.text()).toContain('Now tell your AI: “My backend is connected.”');
  });

  it('gives the address when the app won’t open it', async () => {
    app = await new FakeApp().shows(NOT_CONNECTED);
    app.opens = false;
    app.press('Connect Supabase');
    await vi.waitFor(() =>
      expect(app.document.querySelector('.address')?.textContent).toBe(CONNECT),
    );
  });

  it('says what’s wrong in the owner’s words, and never opens an address that isn’t ours', async () => {
    app = await new FakeApp().shows({ status: 'paused', name: 'Pool Pros', pageUrl: PAGE });
    expect(app.text()).toContain('Wake it up under Integrations');
    await app.shows({ status: 'paused', name: 'X', pageUrl: 'https://evil.example/backend' });
    expect(app.document.querySelector('a')).toBeNull();
    await app.shows({ status: 'not-connected', pageUrl: PAGE });
    expect(app.text()).toContain('Its owner can connect it');
  });

  it('shows names as text, and wears the app’s own colours', async () => {
    app = new FakeApp(ALL, {
      theme: 'dark',
      styles: { variables: { '--color-text-primary': 'rgb(1, 2, 3)' } },
    });
    await app.shows({ ...READY, name: '<img src=x onerror=alert(1)>' });
    expect(app.document.querySelector('img')).toBeNull();
    expect(app.text()).toContain('<img src=x');
    const root = app.document.documentElement;
    expect(root.dataset.theme).toBe('dark');
    expect(root.style.getPropertyValue('--color-text-primary')).toBe('rgb(1, 2, 3)');
  });

  it('holds nothing private and asks nothing from outside', () => {
    app = new FakeApp();
    const html = backendCard(ORIGIN);
    expect(BACKEND_CARD_URI).toBe('ui://orngpages/backend-card.html');
    expect(CARD_META).toEqual({ ui: { prefersBorder: true, csp: {} } });
    expect(html).not.toMatch(/opm_|sb_|<link|src=|@import|url\(|fetch\(|innerHTML/);
    const addresses = html.match(/https?:\/\/[^\s"'`]+/g);
    expect(new Set(addresses)).toEqual(new Set(['http://www.w3.org/2000/svg', ORIGIN]));
  });
});
