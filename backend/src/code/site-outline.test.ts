import { describe, expect, it } from 'vitest';
import { siteOutline } from './site-outline';

const files = new Map([
  [
    'site.json',
    JSON.stringify({
      name: 'Test',
      locale: 'en',
      pages: [{ path: '/', file: 'src/pages/Home.tsx', title: 'Home', inNav: true }],
    }),
  ],
  ['src/Layout.tsx', 'export default function Layout() { return null; }'],
  [
    'src/pages/Home.tsx',
    "import Hero from '../sections/Hero';\nexport default function Home() { return <><Hero /></>; }",
  ],
  ['src/sections/Hero.tsx', 'export default function Hero() { return null; }'],
]);

describe('siteOutline', () => {
  it('lists pages with their sections', () => {
    expect(siteOutline(files).join('\n')).toContain('hero (src/sections/Hero.tsx)');
  });

  it('keeps only pages when compact (context over budget, B9.4.6)', () => {
    const compact = siteOutline(files, { compact: true }).join('\n');
    expect(compact).toContain('Page / "Home"');
    expect(compact).not.toContain('src/sections/Hero.tsx');
    expect(compact).toContain('list_files');
  });
});
