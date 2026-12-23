// oxlint-disable unicorn/consistent-function-scoping -- one script in one page: nothing outside to move to
/*
 * EXTERNAL-BACKEND-PLAN EB5.2: the card `get_backend` shows in the chat. Connect, the wait until it's ready, then what
 * there is and what needs the owner. Every button opens our own page, where they're signed in.
 */
/* global host, el, PRODUCT, ORIGIN */
(() => {
  const POLL_MS = 8_000;
  const POLL_FOR_MS = 5 * 60_000;
  const MAX_ROWS = 6;
  const CONNECTED = 'My backend is connected.';
  const APPROVED = 'My Supabase account is connected. Set up the backend.';

  let projectId = null;
  let now = null;
  /** The owner pressed Connect here: this card waits for them to come back. */
  let opened = false;
  /** It was seen starting or being connected, so "ready" is news the AI should hear. */
  let watched = false;
  let said = false;
  /** The app wouldn't open the page: its address to copy. */
  let address = null;
  let until = 0;
  let timer = null;
  let asking = false;

  const root = document.querySelector('main');

  /** Supabase's icon as the dashboard shows it (VS Code's Material Icon Theme, MIT). */
  const MARK =
    'M29.92 12H16V2.85a1 1 0 0 0-1.78-.624L1.3 18.376A1 1 0 0 0 2.08 20H16v9.15a1 1 0 0 0 1.78.624l12.92-16.15A1 1 0 0 0 29.92 12';
  const mark = () => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 32 32');
    svg.setAttribute('class', 'mark');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', MARK);
    path.setAttribute('fill', '#66bb6a');
    svg.append(path);
    return svg;
  };

  const top = (title, state, tone) =>
    el(
      'div',
      'top',
      mark(),
      el('div', '', el('h1', '', title)),
      state ? el('span', `state ${tone}`, state) : null,
    );

  const openPage = async (url) => {
    address = (await host.open(url)) ? null : url;
    show();
  };
  const tellAi = async () => {
    said = await host.say(now?.approved ? APPROVED : CONNECTED);
    show();
  };

  /** A link to one of our pages. The app opens it when it can; otherwise it's a plain link. */
  const page = (words, url, main, then) => {
    const ours = typeof url === 'string' && url.startsWith(`${ORIGIN}/`);
    const link = el('a', main ? 'button main' : 'button', words);
    if (!ours) return null;
    link.href = url;
    link.target = '_blank';
    link.rel = 'noreferrer noopener';
    link.addEventListener('click', (event) => {
      then?.();
      if (!host.canOpen()) return;
      event.preventDefault();
      void openPage(url);
    });
    return link;
  };

  const press = (words, main, run) => {
    const button = el('button', main ? 'button main' : 'button', words);
    button.type = 'button';
    button.addEventListener('click', run);
    return button;
  };

  const list = (title, rows) =>
    rows.length === 0
      ? null
      : el(
          'section',
          '',
          el('h2', '', title),
          el(
            'ul',
            '',
            ...rows
              .slice(0, MAX_ROWS)
              .map(([name, note]) =>
                el('li', '', el('span', '', name), note ? el('span', '', note) : null),
              ),
          ),
          rows.length > MAX_ROWS ? el('p', 'soft', `And ${rows.length - MAX_ROWS} more.`) : null,
        );

  const counted = (count, one, many) => `${count} ${count === 1 ? one : many}`;

  const PROBLEMS = {
    paused: [
      'Paused',
      'Supabase paused this project because it wasn’t used for a while. Wake it up under Integrations.',
    ],
    revoked: [
      'Disconnected',
      `${PRODUCT} can’t reach your Supabase account any more. Connect it again.`,
    ],
    gone: ['Gone', 'This Supabase project was deleted, or it moved to another account.'],
    failed: ['Not working', 'Supabase couldn’t start this project.'],
    unreachable: ['Not answering', 'Supabase isn’t answering right now. Your data is safe there.'],
  };

  /** EB6.12: the owner did their part; their AI makes the Supabase project. */
  const approved = () => [
    top('Supabase', 'Approved', 'good'),
    el('p', 'soft', 'Your Supabase account is connected. Your AI sets up the rest from here.'),
    el(
      'div',
      'actions',
      watched && !said && host.canSay() ? press('Continue', true, () => void tellAi()) : null,
      page('Choose a Supabase project yourself', now.connectUrl, false, () => {
        opened = true;
        watched = true;
        watch();
      }),
    ),
    watched && !said && !host.canSay() ? el('p', 'soft', `Now tell your AI: “${APPROVED}”`) : null,
  ];

  const connect = () => {
    if (now.approved && now.connectUrl) return approved();
    if (!now.connectUrl) {
      return [
        top('Supabase'),
        el(
          'p',
          'soft',
          now.status === 'not-available'
            ? 'Supabase can’t be connected to this project.'
            : 'Supabase isn’t connected to this project. Its owner can connect it.',
        ),
      ];
    }
    return [
      top('Connect Supabase', opened ? 'Waiting for you' : null, 'busy'),
      el(
        'p',
        'soft',
        opened
          ? 'Finish on the page that opened, then come back here.'
          : 'Sign-in, server functions and a database of your own, in your own Supabase account. Free to start.',
      ),
      el(
        'div',
        'actions',
        page(opened ? 'Open it again' : 'Connect Supabase', now.connectUrl, !opened, () => {
          opened = true;
          watched = true;
          watch();
        }),
        opened && host.canCall() && !watching()
          ? press('Check again', false, () => watch(true))
          : null,
      ),
    ];
  };

  const ready = () => {
    const steps = (now.ownerSteps ?? []).filter((step) => !step.done);
    const changes = now.waiting ?? [];
    const tables = now.tables ?? [];
    const functions = now.functions ?? [];
    const parts = [
      counted(tables.length, 'table', 'tables'),
      functions.length > 0 ? counted(functions.length, 'function', 'functions') : null,
      now.signIn?.accounts ? counted(now.signIn.accounts, 'account', 'accounts') : null,
    ].filter(Boolean);
    const needsYou = steps.length + changes.length > 0;
    const access = list(
      'Who can read what',
      tables.map((table) => [table.name, table.whoCan?.read ?? 'Not open to the site']),
    );
    const details = access
      ? el('details', '', el('summary', '', 'Who can read what'), access)
      : null;
    access?.querySelector('h2').remove();
    return [
      top(now.name ?? 'Supabase', 'Connected', 'good'),
      el(
        'p',
        'soft',
        tables.length === 0 ? 'Ready. Nothing is in it yet.' : `${parts.join(', ')}.`,
      ),
      now.problems?.length
        ? list(
            'Look at this',
            now.problems.map((problem) => [problem]),
          )
        : null,
      list(
        'Waiting for your yes',
        changes.map((change) => [change.title]),
      ),
      list(
        'Needs you',
        steps.map((step) => [step.title]),
      ),
      details,
      el(
        'div',
        'actions',
        watched && !said && host.canSay() ? press('Continue', true, () => void tellAi()) : null,
        page(
          changes.length > 0 ? 'Look at it' : needsYou ? 'See the steps' : 'Open the Supabase page',
          now.pageUrl,
          needsYou,
          () => {
            opened = true;
          },
        ),
      ),
      watched && !said && !host.canSay()
        ? el('p', 'soft', `Now tell your AI: “${CONNECTED}”`)
        : null,
    ];
  };

  const body = () => {
    if (now.status === 'not-connected' || now.status === 'not-available') return connect();
    if (now.status === 'ready') return ready();
    if (now.status === 'starting') {
      return [
        top(now.name ?? 'Supabase', 'Starting', 'busy'),
        el('p', 'soft', 'Supabase is preparing your project. This takes a minute or two.'),
        el(
          'div',
          'actions',
          host.canCall() && !watching() ? press('Check again', false, () => watch(true)) : null,
          page('Open the Supabase page', now.pageUrl, false),
        ),
      ];
    }
    const [word, words] = PROBLEMS[now.status] ?? [
      'Not ready',
      'Your Supabase page, under Integrations, says more.',
    ];
    return [
      top(now.name ?? 'Supabase', word, 'care'),
      el('p', 'soft', words),
      el(
        'div',
        'actions',
        page('Open the Supabase page', now.pageUrl, true, () => (opened = true)),
      ),
    ];
  };

  function show() {
    if (!now) return;
    root.replaceChildren(
      ...body().filter(Boolean),
      ...(address
        ? [el('p', 'soft', 'Open this address in your browser:'), el('div', 'address', address)]
        : []),
    );
  }

  const watching = () => Date.now() < until;
  /** Only while something is on its way: a card in an old chat asks for nothing. */
  const expecting = () =>
    now?.status === 'starting' || (opened && now?.status === 'not-connected' && now.connectUrl);

  function watch(atOnce) {
    if (!host.canCall()) return;
    until = Date.now() + POLL_FOR_MS;
    if (atOnce) void look();
    else next();
    show();
  }

  function next() {
    clearTimeout(timer);
    if (!expecting()) return;
    if (watching()) timer = setTimeout(() => void look(), POLL_MS);
    else show();
  }

  async function look() {
    clearTimeout(timer);
    if (asking || !projectId || !host.canCall()) return;
    if (!document.hidden) {
      asking = true;
      const answer = await host.call('get_backend', { projectId }).catch(() => null);
      asking = false;
      if (answer) take(answer);
    }
    next();
  }

  function take(answer) {
    const before = JSON.stringify(now);
    now = answer;
    if (now.status === 'starting') watched = true;
    // The same answer again leaves the card as it is: an open list stays open.
    if (JSON.stringify(now) !== before) show();
  }

  // Back from our page: what changed there shows at once.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && opened) void look();
  });

  void host.start('backend-card', {
    input: (args) => {
      projectId = args.projectId ?? projectId;
    },
    result: (result) => {
      if (!result.structuredContent) return;
      take(result.structuredContent);
      if (now.status === 'starting') watch();
    },
  });
})();
