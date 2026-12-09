import { describe, expect, it } from 'vitest';
import {
  actionMessages,
  classifyButton,
  fillValue,
  isIntendedRefusal,
  mayReachServer,
  planButtons,
  planFills,
  type ProbeButton,
  type ProbeField,
  probeOwnerLine,
  probePaths,
  probeProblemLine,
  serverMessage,
  writeTarget,
} from './app-probe';

const TODAY = new Date('2026-11-11T09:00:00Z');

function field(patch: Partial<ProbeField>): ProbeField {
  return {
    key: '1',
    tag: 'input',
    type: 'text',
    name: '',
    label: '',
    placeholder: '',
    value: '',
    checked: false,
    required: false,
    min: '',
    max: '',
    step: '',
    maxLength: 0,
    pattern: '',
    options: [],
    ...patch,
  };
}

function button(patch: Partial<ProbeButton>): ProbeButton {
  return {
    index: 0,
    text: '',
    inForm: false,
    inDialog: false,
    inItem: false,
    inNav: false,
    disabled: false,
    menu: false,
    ...patch,
  };
}

describe('fillValue', () => {
  it('fills each type with a plausible value', () => {
    expect(fillValue(field({ type: 'email' }), TODAY)).toMatchObject({
      value: 'probe@example.com',
    });
    expect(fillValue(field({ type: 'tel' }), TODAY)).toMatchObject({ value: '+15555550100' });
    expect(fillValue(field({ type: 'url' }), TODAY)).toMatchObject({
      value: 'https://example.com',
    });
    expect(fillValue(field({ type: 'date' }), TODAY)).toMatchObject({ value: '2026-11-18' });
    expect(fillValue(field({ type: 'time' }), TODAY)).toMatchObject({ value: '18:30' });
    expect(fillValue(field({ type: 'datetime-local' }), TODAY)).toMatchObject({
      value: '2026-11-18T18:30',
    });
    expect(fillValue(field({ tag: 'textarea', type: '' }), TODAY)).toMatchObject({
      action: 'fill',
    });
    expect(fillValue(field({ label: 'Book title' }), TODAY)).toMatchObject({
      value: 'Weekend plan',
    });
    expect(fillValue(field({ label: 'Your name' }), TODAY)).toMatchObject({ value: 'Sam Taylor' });
  });

  it('keeps numbers, dates and text inside the field’s limits', () => {
    expect(fillValue(field({ type: 'number', min: '1', max: '7' }), TODAY)).toMatchObject({
      value: '1',
    });
    expect(fillValue(field({ type: 'number', label: 'Price' }), TODAY)).toMatchObject({
      value: '12',
    });
    expect(fillValue(field({ type: 'number', label: 'Guests', min: '3' }), TODAY)).toMatchObject({
      value: '3',
    });
    expect(
      fillValue(field({ type: 'number', min: '0', step: '5', label: 'price' }), TODAY),
    ).toMatchObject({
      value: '10',
    });
    expect(fillValue(field({ type: 'date', min: '2027-01-01' }), TODAY)).toMatchObject({
      value: '2027-01-01',
    });
    expect(fillValue(field({ type: 'date', max: '2026-11-12' }), TODAY)).toMatchObject({
      value: '2026-11-12',
    });
    expect(fillValue(field({ type: 'time', min: '20:00' }), TODAY)).toMatchObject({
      value: '20:00',
    });
    expect(fillValue(field({ maxLength: 4 }), TODAY)).toMatchObject({ value: 'Samp' });
    expect(fillValue(field({ pattern: '[0-9]{5}' }), TODAY)).toMatchObject({ value: '12345' });
  });

  it('picks the first real option, ticks boxes and skips files, passwords and searches', () => {
    const select = field({
      tag: 'select',
      type: '',
      options: [
        { value: '', text: 'Choose a genre', disabled: false },
        { value: 'gone', text: 'Gone', disabled: true },
        { value: 'fiction', text: 'Fiction', disabled: false },
      ],
    });
    expect(fillValue(select, TODAY)).toEqual({ key: '1', action: 'select', value: 'fiction' });
    expect(fillValue({ ...select, value: 'fiction' }, TODAY)).toMatchObject({ action: 'skip' });
    expect(fillValue(field({ type: 'checkbox' }), TODAY)).toMatchObject({ action: 'check' });
    expect(fillValue(field({ type: 'checkbox', checked: true }), TODAY)).toMatchObject({
      action: 'skip',
    });
    expect(fillValue(field({ type: 'file' }), TODAY)).toMatchObject({ action: 'skip' });
    expect(fillValue(field({ type: 'password' }), TODAY)).toMatchObject({ action: 'skip' });
    expect(fillValue(field({ type: 'search' }), TODAY)).toMatchObject({ action: 'skip' });
    expect(fillValue(field({ tag: 'combobox', type: '' }), TODAY)).toMatchObject({
      action: 'pick',
    });
    // A value the page put there (a default) stays.
    expect(fillValue(field({ value: 'Normal' }), TODAY)).toMatchObject({ action: 'skip' });
  });

  it('ticks the first checkbox or radio of each group only', () => {
    const fills = planFills(
      [
        field({ key: 'a', type: 'radio', name: 'size' }),
        field({ key: 'b', type: 'radio', name: 'size' }),
        field({ key: 'c', type: 'checkbox', name: 'tags' }),
        field({ key: 'd', type: 'checkbox', name: 'tags' }),
        field({ key: 'e', type: 'radio', name: 'when' }),
        field({ key: 'f', type: 'radio', name: 'when', checked: true }),
      ],
      TODAY,
    );
    expect(fills.map((fill) => `${fill.key}:${fill.action}`)).toEqual([
      'a:check',
      'b:skip',
      'c:check',
      'd:skip',
      'e:skip',
      'f:skip',
    ]);
  });
});

describe('which buttons are pressed', () => {
  it('presses add buttons and list actions, never destructive ones', () => {
    expect(classifyButton(button({ text: 'Suggest a book' }))).toEqual({ role: 'opener' });
    expect(classifyButton(button({ text: '+' }))).toEqual({ role: 'opener' });
    expect(classifyButton(button({ text: 'New expense' }))).toEqual({ role: 'opener' });
    expect(classifyButton(button({ text: 'Vote', inItem: true }))).toEqual({
      role: 'action',
      verb: 'vote',
    });
    expect(classifyButton(button({ text: 'Done Read 10 pages', inItem: true }))).toMatchObject({
      verb: 'done',
    });
    expect(classifyButton(button({ text: 'RSVP', inItem: true }))).toMatchObject({ verb: 'rsvp' });
    for (const text of [
      'Delete',
      'Remove member',
      'Sign out',
      'Log out',
      'Cancel subscription',
      'Pay now',
      'Checkout',
      'Undo Read',
      'Leave group',
    ]) {
      expect([text, classifyButton(button({ text, inItem: true })).role]).toEqual([text, 'skip']);
      expect([text, classifyButton(button({ text })).role]).toEqual([text, 'skip']);
    }
    expect(classifyButton(button({ text: 'Leave a review' })).role).toBe('skip');
    expect(classifyButton(button({ text: 'Add card', inForm: true })).role).toBe('skip');
    expect(classifyButton(button({ text: 'Add', disabled: true })).role).toBe('skip');
    expect(classifyButton(button({ text: 'Move right', inItem: true })).role).toBe('skip');
  });

  it('presses one list action of each kind, and each add button once', () => {
    const { openers, actions } = planButtons([
      button({ index: 1, text: 'Add book' }),
      button({ index: 2, text: 'Add book' }),
      button({ index: 3, text: 'Like', inItem: true }),
      button({ index: 4, text: 'Like', inItem: true }),
      button({ index: 5, text: 'Vote', inItem: true }),
    ]);
    expect(openers.map((each) => each.index)).toEqual([1]);
    expect(actions.map((each) => each.index)).toEqual([3, 5]);
  });
});

describe('what counts as a refused save', () => {
  it('watches record and action writes, not reads', () => {
    expect(writeTarget('POST', 'http://p.localhost/_api/v1/collections/suggestions')).toEqual({
      kind: 'collection',
      name: 'suggestions',
      method: 'POST',
    });
    expect(
      writeTarget('PATCH', 'http://p.localhost/_api/v1/collections/cards/0190-aa'),
    ).toMatchObject({ kind: 'collection', name: 'cards', method: 'PATCH' });
    expect(writeTarget('POST', 'http://p.localhost/_api/v1/actions/vote')).toMatchObject({
      kind: 'action',
      name: 'vote',
    });
    expect(writeTarget('POST', 'http://p.localhost/_api/v1/collections/cards/query')).toBeNull();
    expect(writeTarget('GET', 'http://p.localhost/_api/v1/collections/cards/1')).toBeNull();
    expect(writeTarget('POST', 'http://p.localhost/_api/v1/auth/logout')).toBeNull();
  });

  it('lets only reads and record writes reach the server', () => {
    const origin = 'http://p.localhost:3010';
    expect(mayReachServer('GET', `${origin}/books`, origin)).toBe(true);
    expect(mayReachServer('POST', `${origin}/_api/v1/collections/books`, origin)).toBe(true);
    expect(mayReachServer('POST', `${origin}/_api/v1/collections/books/query`, origin)).toBe(true);
    expect(mayReachServer('POST', `${origin}/_api/v1/auth/logout`, origin)).toBe(false);
    expect(mayReachServer('POST', `${origin}/_api/v1/files`, origin)).toBe(false);
    expect(mayReachServer('POST', `${origin}/_forms/contact`, origin)).toBe(false);
    expect(mayReachServer('POST', 'https://checkout.stripe.com/pay', origin)).toBe(false);
  });

  it("reads the server's own message", () => {
    expect(serverMessage('{"statusCode":404,"message":"Collection not found"}')).toBe(
      'Collection not found',
    );
    expect(serverMessage('{"message":["a is required","b is required"]}')).toBe(
      'a is required; b is required',
    );
    expect(serverMessage('{"error":{"message":"Nope"}}')).toBe('Nope');
    expect(serverMessage('<h1>Bad gateway</h1>')).toBe('Bad gateway');
  });

  it("leaves out refusals the app means: limits, clashes and its actions' own checks", () => {
    const messages = actionMessages(
      JSON.stringify({
        version: 1,
        actions: { vote: { steps: { once: { op: 'assert', message: 'You already voted' } } } },
      }),
    );
    expect(isIntendedRefusal(409, 'Duplicate habitId, day', messages)).toBe(true);
    expect(isIntendedRefusal(429, 'Too many requests', messages)).toBe(true);
    expect(isIntendedRefusal(400, 'You already voted', messages)).toBe(true);
    expect(isIntendedRefusal(404, 'Collection not found', messages)).toBe(false);
    expect(isIntendedRefusal(400, 'Priority must be one of: Low, Normal, High', messages)).toBe(
      false,
    );
    expect(isIntendedRefusal(403, 'Operation not permitted', messages)).toBe(false);
  });
});

describe('how a problem reads', () => {
  it('for the builder: page, control, target, the server’s words and the fix', () => {
    expect(
      probeProblemLine({
        path: '/books',
        control: 'Add suggestion',
        kind: 'refused',
        target: { kind: 'collection', name: 'suggestions', method: 'POST' },
        status: 400,
        message:
          'suggestedBy must be the id of one of the members ("members"), and it was sent one that isn\'t (or that this person can\'t see)',
      }),
    ).toBe(
      'On /books, "Add suggestion" was refused by the server (saving a new record in "suggestions"): suggestedBy must be the id of one of the members ("members"), and it was sent one that isn\'t (or that this person can\'t see). Make the page send what the field expects, or change the field.',
    );
    expect(
      probeProblemLine({
        path: '/meals',
        control: 'Save recipe',
        kind: 'refused',
        target: { kind: 'collection', name: 'recipes', method: 'POST' },
        status: 404,
        message: 'Collection not found',
      }),
    ).toContain('The app has no "recipes" collection');
    expect(
      probeProblemLine({
        path: '/events',
        control: 'RSVP',
        kind: 'error',
        message: 'Cannot read properties of undefined (reading id)',
      }),
    ).toBe(
      'On /events, pressing "RSVP" threw an error in the browser: Cannot read properties of undefined (reading id). Fix the code behind it so it works, and show a clear message if a save can fail.',
    );
  });

  it('for the owner: the button and the page, no server words', () => {
    expect(
      probeOwnerLine({
        path: '/books',
        title: 'Books',
        control: 'Suggest a book',
        kind: 'refused',
        message: 'x',
      }),
    ).toBe('The "Suggest a book" button on the Books page doesn\'t save yet');
    expect(probeOwnerLine({ path: '/', control: 'Vote', kind: 'error', message: 'x' })).toBe(
      'The "Vote" button on the home page shows an error',
    );
  });
});

describe('probePaths', () => {
  const pages = [
    { path: '/books', render: 'app' as const },
    { path: '/', render: 'app' as const },
    { path: '/books/:id', render: 'app' as const },
    { path: '/sign-in', render: 'app' as const },
    { path: '/about', render: 'static' as const },
  ];

  it('opens every app screen when the data files changed, home first', () => {
    expect(probePaths(pages, ['/books'], ['app/schema.json'])).toEqual(['/', '/books']);
  });

  it('opens only the changed screens otherwise, and none after a theme change', () => {
    expect(probePaths(pages, ['/books', '/about'], ['src/pages/Books.tsx'])).toEqual(['/books']);
    expect(probePaths(pages, ['/'], ['theme.json'])).toEqual([]);
  });
});
