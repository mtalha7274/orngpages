import { describe, expect, it } from 'vitest';
import { applyContentOps } from './content-edits';

/** The patterns of a generated app (the 2026-10-18 dating app): words passed into shared components, a menu list
 * each page keeps, shadcn cards whose own elements are what the preview stamps. */
const SITE_JSON = JSON.stringify(
  {
    name: 'Dating App',
    locale: 'en',
    pages: [
      { path: '/', file: 'src/pages/Home.tsx', title: 'Dating App', render: 'app' },
      { path: '/matches', file: 'src/pages/Matches.tsx', title: 'Matches', render: 'app' },
      { path: '/chat/:id', file: 'src/pages/Chat.tsx', title: 'Chat', render: 'app' },
    ],
  },
  null,
  2,
);

const PAGE_HEADER = `export default function PageHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl">{title}</h1>
      {description && <p aria-label="Matches">{description}</p>}
    </div>
  );
}
`;

const APP_SHELL = `import { Link, useSite } from '@orngpages/site-kit';
export default function AppShell({ children, nav }: { children: React.ReactNode; nav: { to: string; label: string }[] }) {
  const { name } = useSite();
  return (
    <div>
      <header data-section-id="app-header">
        <Link to="/">{name}</Link>
        <nav>{nav.map((item) => <Link key={item.to} to={item.to}>{item.label}</Link>)}</nav>
      </header>
      <main>{children}</main>
    </div>
  );
}
`;

const CARD = `export function Card(props: React.ComponentProps<'div'>) {
  return <div className="card" {...props} />;
}
export function CardTitle(props: React.ComponentProps<'h3'>) {
  return <h3 className="card-title" {...props} />;
}
`;

const SIGN_IN_CARD = `import { Card, CardTitle } from '../ui/card';
export default function SignInCard({ title }: { title?: string }) {
  return (
    <Card>
      <CardTitle>{title ?? 'Sign in'}</CardTitle>
    </Card>
  );
}
`;

const MATCHES = `import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Card, CardTitle } from '../components/ui/card';

const NAV = [
  { to: '/', label: 'Home' },
  { to: '/matches', label: 'Matches' },
];

export default function Matches({ user }: { user: boolean }) {
  if (!user) {
    return (
      <div className="center">
        <SignInCard title="Your matches live here" />
      </div>
    );
  }
  const status = 'Matches';
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Matches" description="When you both like each other, you can talk." />
      {status === 'Matches' ? null : null}
      <div className="cards">
        <Card>
          <CardTitle>You're all set</CardTitle>
        </Card>
      </div>
    </AppShell>
  );
}
`;

const HOME = `import AppShell from '../components/app/AppShell';
import { Heart } from 'lucide-react';

const NAV = [
  { to: '/', label: 'Home', icon: Heart },
  { to: '/matches', label: 'Matches', icon: Heart },
];

export default function Home() {
  return <AppShell nav={NAV}><p>Welcome in</p></AppShell>;
}
`;

const CHAT = `import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';

const NAV = [
  { to: '/', label: 'Home' },
  { to: '/matches', label: 'Matches' },
];

export default function Chat() {
  return <AppShell nav={NAV}><PageHeader title="Matches" /></AppShell>;
}
`;

const files = new Map([
  ['site.json', SITE_JSON],
  ['src/components/app/PageHeader.tsx', PAGE_HEADER],
  ['src/components/app/AppShell.tsx', APP_SHELL],
  ['src/components/app/SignInCard.tsx', SIGN_IN_CARD],
  ['src/components/ui/card.tsx', CARD],
  ['src/pages/Matches.tsx', MATCHES],
  ['src/pages/Home.tsx', HOME],
  ['src/pages/Chat.tsx', CHAT],
]);

const text = (
  before: string,
  after: string,
  source: string | undefined,
  extra: { sourceChain?: string[]; pagePath?: string } = {},
) => ({ kind: 'text' as const, before, after, occurrence: 0, source, ...extra });

describe('Edit text finds words wherever the project writes them', () => {
  it("changes a heading's words in the page that passes them in, not the menu or a comparison", () => {
    const changed = applyContentOps(files, 'region:page-header', [
      text('Matches', 'Your matches', 'src/components/app/PageHeader.tsx:4:7', {
        sourceChain: ['src/components/app/PageHeader.tsx:3:5'],
        pagePath: '/matches',
      }),
    ]);
    expect([...changed.keys()]).toEqual(['src/pages/Matches.tsx']);
    const matches = changed.get('src/pages/Matches.tsx')!;
    expect(matches).toContain('<PageHeader title="Your matches"');
    expect(matches).toContain("label: 'Matches'");
    expect(matches).toContain("status === 'Matches'");
  });

  it('changes a menu label on every page that keeps a copy of the menu, so it never looks undone', () => {
    const changed = applyContentOps(files, 'app-header', [
      text('Matches', 'My matches', 'src/components/app/AppShell.tsx:8:33', {
        sourceChain: ['src/components/app/AppShell.tsx:8:9', 'src/components/app/AppShell.tsx:6:7'],
        pagePath: '/matches',
      }),
    ]);
    expect([...changed.keys()].toSorted()).toEqual([
      'src/pages/Chat.tsx',
      'src/pages/Home.tsx',
      'src/pages/Matches.tsx',
    ]);
    for (const content of changed.values()) {
      expect(content).toContain("label: 'My matches'");
    }
    expect(changed.get('src/pages/Chat.tsx')).toContain('<PageHeader title="Matches"');
  });

  it("changes a card title written in the page, though the card's own element is what was stamped", () => {
    const changed = applyContentOps(files, 'region:matches', [
      text("You're all set", 'Ready when you are', 'src/components/ui/card.tsx:5:10', {
        sourceChain: ['src/components/ui/card.tsx:2:10', 'src/pages/Matches.tsx:24:7'],
        pagePath: '/matches',
      }),
    ]);
    expect(changed.get('src/pages/Matches.tsx')).toContain(
      '<CardTitle>Ready when you are</CardTitle>',
    );
  });

  it('changes words a page gives a component that passes them on (sign-in card title)', () => {
    const changed = applyContentOps(files, 'region:matches', [
      text('Your matches live here', 'Matches wait inside', 'src/components/ui/card.tsx:5:10', {
        sourceChain: ['src/components/ui/card.tsx:2:10', 'src/pages/Matches.tsx:14:7'],
        pagePath: '/matches',
      }),
    ]);
    expect(changed.get('src/pages/Matches.tsx')).toContain(
      '<SignInCard title="Matches wait inside" />',
    );
  });

  it("changes the app's name in site.json", () => {
    const changed = applyContentOps(files, 'app-header', [
      text('Dating App', 'Kindred', 'src/components/app/AppShell.tsx:7:9', {
        sourceChain: ['src/components/app/AppShell.tsx:6:7'],
        pagePath: '/chat/123',
      }),
    ]);
    expect([...changed.keys()]).toEqual(['site.json']);
    expect(JSON.parse(changed.get('site.json')!)).toMatchObject({
      name: 'Kindred',
      pages: [{ title: 'Dating App' }, {}, {}],
    });
  });

  it('says where to change words that come from the data', () => {
    expect(() =>
      applyContentOps(files, 'region:page-header', [
        text('Ava', 'Eve', 'src/components/app/PageHeader.tsx:4:7', { pagePath: '/matches' }),
      ]),
    ).toThrow(/Cloud → Database/);
  });

  it("doesn't guess for words the platform drew around a stamped element", () => {
    expect(() =>
      applyContentOps(files, 'region:matches', [
        text('Matches', 'x', undefined, {
          sourceChain: ['src/pages/Matches.tsx:14:7'],
          pagePath: '/matches',
        }),
      ]),
    ).toThrow(/isn't written in your project's code/);
  });
});

const LAYOUT = `import { useSite } from '@orngpages/site-kit';
export default function Layout({ children }: { children: React.ReactNode }) {
  const { name, year } = useSite();
  return (
    <>
      {children}
      <footer data-section-id="footer">
        <p className="small">
          © {year} {name}
        </p>
      </footer>
    </>
  );
}
`;

/** A published-style page renders `© {year} {name}` as one piece of text. */
describe('Edit text on a line with filled-in values', () => {
  const site = new Map([['src/Layout.tsx', LAYOUT]]);
  const edit = (before: string, after: string) =>
    applyContentOps(site, 'footer', [text(before, after, 'src/Layout.tsx:8:9')]).get(
      'src/Layout.tsx',
    )!;

  it('changes the written words around them', () => {
    expect(edit('© 2026 Ember & Oak', 'Copyright 2026 Ember & Oak')).toContain(
      'Copyright {year} {name}',
    );
  });

  it('adds words after them', () => {
    expect(edit('© 2026 Ember & Oak', '© 2026 Ember & Oak. All rights reserved.')).toContain(
      '{name}. All rights reserved.',
    );
  });

  it('refuses to change a filled-in value, and says why', () => {
    expect(() => edit('© 2026 Ember & Oak', '© 2025 Ember & Oak')).toThrow(
      /filled in automatically/,
    );
  });
});
