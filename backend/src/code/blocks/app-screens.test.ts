import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { BANNED_CODE, importRefusal } from '@repo/shared/app';
import { beforeAll, describe, expect, it } from 'vitest';
import { SiteBuildService } from '../build/site-build.service';
import { sectionsToCode } from '../convert/sections-to-code';
import { copyProblems } from '../copy-lint';
import { DESIGN_PACKS, renderPack } from '../packs';
import { syncScaffold } from '../scaffold';
import { APP_SCREEN_BLOCKS, APP_SCREEN_FILES } from '.';

const builder = new SiteBuildService();

const SCHEMA = {
  version: 1,
  collections: {
    people: {
      label: 'People',
      kind: 'content',
      fields: {
        name: { type: 'text', required: true },
        city: { type: 'text' },
        about: { type: 'longText' },
        age: { type: 'integer' },
        photos: { type: 'images' },
        interests: { type: 'json' },
      },
      rules: { list: 'true', view: 'true' },
    },
  },
};

/** The screens a build writes from the blocks: every block used once, its records from the kit's hooks. */
const SCREENS: Record<string, string> = {
  'src/nav.ts': `import { Compass, LayoutGrid, MessageCircle, User, Users } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Discover', icon: Compass },
  { to: '/people', label: 'People', icon: Users },
  { to: '/messages', label: 'Messages', icon: MessageCircle },
  { to: '/board', label: 'Board', icon: LayoutGrid },
  { to: '/profile', label: 'Profile', icon: User },
];
`,
  'src/pages/Home.tsx': `import { useState } from 'react';
import { useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import SwipeDeck, { DeckPhoto } from '../components/app/SwipeDeck';
import { NAV } from '../nav';

export default function Home() {
  const { records, loading } = useRecords('people', { limit: 20 });
  const [liked, setLiked] = useState<string[]>([]);
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Discover" description={liked.length + ' liked'} />
      <SwipeDeck
        items={records}
        loading={loading}
        getKey={(person) => person.id}
        onSwipe={(person, direction) => {
          if (direction === 'like') setLiked((ids) => [...ids, person.id]);
        }}
        renderCard={(person) => (
          <DeckPhoto
            src={person.photos?.[0]}
            alt={person.name}
            title={person.name + (person.age ? ', ' + person.age : '')}
            subtitle={person.city}
            tags={Array.isArray(person.interests) ? person.interests.map(String) : []}
          />
        )}
      />
    </AppShell>
  );
}
`,
  'src/pages/People.tsx': `import { useRecords } from '@orngpages/site-kit';
import { Users } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import ListItem from '../components/app/ListItem';
import PageHeader from '../components/app/PageHeader';
import PhotoCard from '../components/app/PhotoCard';
import SearchList from '../components/app/SearchList';
import { NAV } from '../nav';

export default function People() {
  const { records, loading } = useRecords('people');
  return (
    <AppShell nav={NAV}>
      <PageHeader title="People" />
      <SearchList
        items={records}
        loading={loading}
        getKey={(person) => person.id}
        searchText={(person) => person.name + ' ' + (person.city ?? '')}
        filters={[{ id: 'leeds', label: 'Leeds', test: (person) => person.city === 'Leeds' }]}
        renderItem={(person) => <ListItem title={person.name} subtitle={person.city} to={'/people/' + person.id} />}
        empty={<EmptyState icon={Users} title="No one yet" />}
      />
      <SearchList
        layout="grid"
        items={records}
        getKey={(person) => person.id}
        searchText={(person) => person.name}
        renderItem={(person) => (
          <PhotoCard src={person.photos?.[0] ?? ''} alt={person.name} title={person.name} to={'/people/' + person.id} />
        )}
      />
    </AppShell>
  );
}
`,
  'src/pages/Person.tsx': `import { useRecords, useRouteParams } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DetailView from '../components/app/DetailView';
import { Button } from '../components/ui/button';
import { NAV } from '../nav';

export default function Person() {
  const { id } = useRouteParams();
  const { records, loading } = useRecords('people');
  const person = records.find((record) => record.id === id);
  return (
    <AppShell nav={NAV}>
      <DetailView
        back={{ to: '/people', label: 'People' }}
        loading={loading}
        title={person?.name}
        subtitle={person?.city}
        photo={person?.photos?.[0]}
        photoAlt={person?.name}
        facts={[{ label: 'Age', value: person?.age ?? '' }]}
        actions={<Button>Message</Button>}
      >
        <p>{person?.about}</p>
      </DetailView>
    </AppShell>
  );
}
`,
  'src/pages/Messages.tsx': `import { useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import Inbox from '../components/app/Inbox';
import PageHeader from '../components/app/PageHeader';
import { NAV } from '../nav';

export default function Messages() {
  const { records, loading } = useRecords('people');
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Messages" />
      <Inbox
        loading={loading}
        people={records.map((person) => ({ id: person.id, to: '/people/' + person.id, name: person.name, photo: person.photos?.[0] }))}
        entries={records.map((person, index) => ({
          id: person.id,
          to: '/people/' + person.id,
          name: person.name,
          photo: person.photos?.[0],
          preview: person.about,
          unread: index === 0,
        }))}
        empty={<p className="text-sm text-muted-foreground">No messages yet.</p>}
      />
    </AppShell>
  );
}
`,
  'src/pages/Board.tsx': `import { useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DataTable from '../components/app/DataTable';
import PageHeader from '../components/app/PageHeader';
import StatTiles from '../components/app/StatTiles';
import { NAV } from '../nav';

export default function Board() {
  const { records, loading } = useRecords('people');
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Board" />
      <div className="space-y-6">
        <StatTiles
          loading={loading}
          stats={[
            { label: 'People', value: records.length },
            { label: 'In Leeds', value: records.filter((person) => person.city === 'Leeds').length, change: { text: '2 this week', up: true } },
          ]}
        />
        <DataTable
          caption="People"
          rows={records}
          loading={loading}
          getKey={(person) => person.id}
          rowTo={(person) => '/people/' + person.id}
          columns={[
            { key: 'name', label: 'Name', render: (person) => person.name, sortValue: (person) => person.name },
            { key: 'city', label: 'City', render: (person) => person.city, wide: true },
            { key: 'age', label: 'Age', align: 'right', render: (person) => person.age, sortValue: (person) => person.age },
          ]}
        />
      </div>
    </AppShell>
  );
}
`,
  'src/pages/Profile.tsx': `import { useAuth } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import ProfileView from '../components/app/ProfileView';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { NAV } from '../nav';

export default function Profile() {
  const { user } = useAuth();
  return (
    <AppShell nav={NAV}>
      {user ? (
        <ProfileView
          name={user.email}
          line="Leeds"
          actions={<Button variant="outline">Edit profile</Button>}
          stats={[{ label: 'Likes', value: 12 }, { label: 'Matches', value: 3 }]}
          about="Walks, coffee and old films."
          tags={['Hiking', 'Jazz']}
          details={[{ label: 'Looking for', value: 'Friends' }]}
        />
      ) : (
        <SignInCard />
      )}
    </AppShell>
  );
}
`,
};

const PAGES = [
  { path: '/', file: 'src/pages/Home.tsx', title: 'Discover', render: 'app' },
  { path: '/people', file: 'src/pages/People.tsx', title: 'People', render: 'app' },
  {
    path: '/people/:id',
    file: 'src/pages/Person.tsx',
    title: 'Person',
    render: 'app',
    inNav: false,
  },
  { path: '/messages', file: 'src/pages/Messages.tsx', title: 'Messages', render: 'app' },
  { path: '/board', file: 'src/pages/Board.tsx', title: 'Board', render: 'app' },
  { path: '/profile', file: 'src/pages/Profile.tsx', title: 'Profile', render: 'app' },
];

/** Each app frame once: the looks that share the default AppShell build the same files. */
const FRAMES = [
  ...new Map(
    DESIGN_PACKS.filter((pack) => pack.kind === 'app').map((pack) => [
      pack.files['src/components/app/AppShell.tsx'],
      pack,
    ]),
  ).values(),
];

describe('app screen blocks (BUILDER-ENHANCEMENTS EN20)', () => {
  let starter: Map<string, string>;
  beforeAll(async () => {
    starter = new Map(
      Object.entries(
        await sectionsToCode(
          {
            theme: THEME_PRESETS[0]!.theme,
            siteSettings: FIXTURE_SETTINGS,
            seo: {},
            sections: DEMO_PAGE_SECTIONS,
            assets: FIXTURE_ASSETS,
          },
          2026,
        ),
      ),
    );
  }, 60_000);

  it('ships every block in every app look, each exporting its own component, within the site code rules', () => {
    expect(new Set(APP_SCREEN_BLOCKS.map((block) => block.id)).size).toBe(APP_SCREEN_BLOCKS.length);
    for (const block of APP_SCREEN_BLOCKS) {
      expect(block.source).toContain(`export default function ${block.name}`);
      expect(BANNED_CODE.filter((rule) => rule.pattern.test(block.source))).toEqual([]);
      for (const [, specifier] of block.source.matchAll(/from '([^']+)'/g)) {
        expect([specifier, importRefusal(specifier!)]).toEqual([specifier, null]);
      }
      expect(block.source).not.toMatch(/\u2014/);
    }
    for (const pack of DESIGN_PACKS.filter((candidate) => candidate.kind === 'app')) {
      for (const path of Object.keys(APP_SCREEN_FILES)) {
        expect(pack.files[path] === APP_SCREEN_FILES[path] ? '' : `${pack.id} ${path}`).toBe('');
      }
    }
    expect(FRAMES.map((pack) => pack.id)).toEqual(
      expect.arrayContaining(['sunny-pop', 'ops-console']),
    );
    expect(FRAMES).toHaveLength(3);
  });

  it.each(FRAMES.map((pack) => [pack.id, pack] as const))(
    '%s: a dating app made from the blocks passes the build gate',
    async (_, pack) => {
      const site = new Map(starter);
      for (const [path, content] of renderPack(pack, { type: 'Dating', photos: [] })) {
        site.set(path, content);
      }
      const manifest = JSON.parse(site.get('site.json')!) as { pages: unknown[] };
      manifest.pages = PAGES;
      site.set('site.json', JSON.stringify(manifest, null, 2));
      site.set('app/schema.json', JSON.stringify(SCHEMA));
      for (const [path, content] of Object.entries(SCREENS)) {
        site.set(path, content);
      }
      syncScaffold(site);
      const build = await builder.build(site);
      expect(build.diagnostics).toEqual([]);
      expect(build.ok).toBe(true);
      expect(copyProblems(site, Object.keys(APP_SCREEN_FILES))).toEqual([]);
    },
    90_000,
  );
});
