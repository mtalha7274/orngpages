import { describe, expect, it } from 'vitest';
import type { FeatureIntentService } from '../../apps/feature-intent.service';
import type { StoreContractService } from '../../apps/store/store-contract';
import type { CodeStoreService } from '../code-store.service';
import { CheckSiteTool } from './code.tools';

const SITE = JSON.stringify({ pages: [{ path: '/', file: 'src/pages/Home.tsx' }] });

function check(files: Record<string, string>, formKeys: string[] = []) {
  const store = {
    buildCurrent: () =>
      Promise.resolve({
        ok: true,
        diagnostics: [],
        warnings: [],
        pages: { '/': '<main></main>' },
        formKeys,
      }),
    head: () => Promise.resolve({ versionId: 'test-version', contentVersion: 1 }),
    readFiles: () => Promise.resolve(new Map(Object.entries({ 'site.json': SITE, ...files }))),
  } as unknown as CodeStoreService;
  return new CheckSiteTool(
    store,
    { verification: () => Promise.resolve([]) } as unknown as FeatureIntentService,
    { problems: () => Promise.resolve([]) } as unknown as StoreContractService,
  ).execute({
    project: { id: 'p', intakeAnswers: {} },
  } as never) as unknown as Promise<
    Record<string, unknown> & { problems: string[]; warning?: string }
  >;
}

describe('check_site (CHAT-RELIABILITY-PLAN R1.2)', () => {
  it('reports the blank first build: an empty page and a section no page uses', async () => {
    const result = await check({
      'src/pages/Home.tsx': 'export default function Home() {\n  return <></>;\n}\n',
      'src/sections/Newsletter.tsx':
        'import { LeadForm } from \'@orngpages/site-kit\';\nexport default function Newsletter() { return <section data-section-id="newsletter"><LeadForm formKey="n" /></section>; }',
      'src/Layout.tsx': 'export default function Layout({ children }) { return <>{children}</>; }',
    });
    expect(result.builds).toBe(true);
    expect(result.problems).toEqual([
      expect.stringContaining('Page / (src/pages/Home.tsx) shows no sections'),
      expect.stringContaining("src/sections/Newsletter.tsx isn't used on any page"),
    ]);
    expect(result.warning).toContain(
      'src/sections/Newsletter.tsx has a <LeadForm> but no page uses it',
    );
  });

  it('is quiet for a page that renders its sections', async () => {
    const result = await check(
      {
        'src/pages/Home.tsx':
          "import Hero from '../sections/Hero';\nimport Contact from '../sections/Contact.tsx';\nexport default function Home() { return <><Hero /><Contact /></>; }",
        'src/sections/Hero.tsx':
          'export default function Hero() { return <section data-section-id="hero" />; }',
        'src/sections/Contact.tsx':
          'export default function Contact() { return <section data-section-id="contact" />; }',
        'src/sections/Footer.tsx':
          'export default function Footer() { return <footer data-section-id="footer" />; }',
        'src/Layout.tsx':
          "import Footer from './sections/Footer';\nexport default function Layout() { return <Footer />; }",
      },
      ['contact'],
    );
    expect(result.problems).toEqual([]);
    expect(result.warning).toBeUndefined();
  });
});
