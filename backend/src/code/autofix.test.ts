import { describe, expect, it } from 'vitest';
import {
  autofix,
  fixAppPageRender,
  fixCodeFence,
  fixHelperImports,
  fixApostropheStrings,
  fixImportStyle,
  fixMissingFinalBrace,
  fixUnclosedJsxExpressions,
  fixNameClashes,
  fixReactImports,
  fixSrcAlias,
  tagPageSections,
} from './autofix';

describe('autofix (AI-COST-PLAN Q3.4)', () => {
  it('maps made-up theme variables, adds kit imports and fixes class=', () => {
    const files = new Map([
      [
        'src/styles.css',
        '.hero { background: var(--c-background); color: var(--color-foreground); }',
      ],
      [
        'src/sections/Hero.tsx',
        'import { Icon } from \'@orngpages/site-kit\';\nexport default function Hero() {\n  return <section class="hero"><Icon name="paw" /><LeadForm formKey="c" /></section>;\n}\n',
      ],
    ]);
    expect(autofix(files, files.keys())).toEqual(['src/styles.css', 'src/sections/Hero.tsx']);
    expect(files.get('src/styles.css')).toBe(
      '.hero { background: var(--c-bg); color: var(--c-fg); }',
    );
    const hero = files.get('src/sections/Hero.tsx')!;
    expect(hero).toContain("import { Icon, LeadForm } from '@orngpages/site-kit';");
    expect(hero).toContain('<section className="hero">');
  });

  it('fixes the kit props models get wrong (FOLLOW-THROUGH-PLAN T4.3)', () => {
    const files = new Map([
      ['src/sections/Contact.tsx', '<LeadForm formKey="quote" />'],
      [
        'src/sections/Cta.tsx',
        'import { Link, LeadForm } from \'@orngpages/site-kit\';\nexport default function Cta() {\n  return <div><Link className="btn" href="/contact">Go</Link><LeadForm submitLabel="Send" /></div>;\n}\n',
      ],
    ]);
    expect(autofix(files, ['src/sections/Cta.tsx'])).toEqual(['src/sections/Cta.tsx']);
    const cta = files.get('src/sections/Cta.tsx')!;
    expect(cta).toContain('<Link className="btn" to="/contact">');
    expect(cta).toContain('<LeadForm formKey="quote" submitLabel="Send" />');
  });

  it("leaves a site's own Link component alone", () => {
    const source =
      'function Link({ href, children }) { return <a href={href}>{children}</a>; }\nexport default function A() { return <Link href="/x">x</Link>; }\n';
    const files = new Map([['src/sections/A.tsx', source]]);
    autofix(files, files.keys());
    expect(files.get('src/sections/A.tsx')).toContain('<Link href="/x">');
  });

  it('leaves declared variables and unknown names alone', () => {
    const files = new Map([
      [
        'src/styles.css',
        ':root { --brand-glow: red; } a { color: var(--brand-glow); border: var(--whatever); }',
      ],
    ]);
    expect(autofix(files, files.keys())).toEqual([]);
  });

  it('gives a page its own sections an id, keeping the ones that have one (CHAT-PANEL-PLAN CP2.3)', () => {
    const page = `<><section className="a" /><section data-section-id="home" className="b" /><section className="c" /></>`;
    expect(tagPageSections(page, 'src/pages/Home.tsx')).toBe(
      `<><section data-section-id="home-2" className="a" /><section data-section-id="home" className="b" /><section data-section-id="home-3" className="c" /></>`,
    );
  });
});

describe('fixNameClashes (BQ1.5)', () => {
  it('renames a page named like what it imports, keeping the JSX on the import', () => {
    const page =
      "import About from '../sections/About';\nimport Team from '../sections/Team';\n\nexport default function About() {\n  return (\n    <>\n      <About />\n      <Team />\n    </>\n  );\n}\n";
    expect(fixNameClashes(page, 'src/pages/About.tsx')).toBe(
      page.replace('export default function About()', 'export default function AboutPage()'),
    );
    const cart =
      "import { Cart, Link } from '@orngpages/site-kit';\nconst Cart = () => <Cart />;\nexport default Cart;\n";
    expect(fixNameClashes(cart, 'src/pages/Cart.tsx')).toBe(
      "import { Cart, Link } from '@orngpages/site-kit';\nconst CartPage = () => <Cart />;\nexport default CartPage;\n",
    );
    const fine =
      "import Hero from '../sections/Hero';\nexport default function Home() {\n  return <Hero />;\n}\n";
    expect(fixNameClashes(fine, 'src/pages/Home.tsx')).toBe(fine);
  });
});

describe('fixSrcAlias (BQ3.3)', () => {
  it("turns shadcn's @/ imports into relative paths", () => {
    expect(
      fixSrcAlias(
        "import { Button } from '@/components/ui/button';\nimport { cn } from \"@/lib/utils\";\nimport '@/styles.css';\nimport { Link } from '@orngpages/site-kit';",
        'src/pages/Home.tsx',
      ),
    ).toBe(
      "import { Button } from '../components/ui/button';\nimport { cn } from \"../lib/utils\";\nimport '../styles.css';\nimport { Link } from '@orngpages/site-kit';",
    );
    expect(fixSrcAlias("import X from '@/sections/X';", 'src/Layout.tsx')).toBe(
      "import X from './sections/X';",
    );
  });
});

// BQ9: the 2026-10-18 benchmark's "No matching export … for import \"default\"".
describe('fixImportStyle', () => {
  const files = new Map([
    [
      'src/components/ui/textarea.tsx',
      'export { Textarea };\nfunction Textarea() { return null; }',
    ],
    ['src/sections/Hero.tsx', 'export default function Hero() { return null; }'],
  ]);

  it('matches an import to how the file exports it', () => {
    expect(
      fixImportStyle(
        "import Textarea from '../components/ui/textarea';\nimport { Hero } from './Hero';",
        'src/sections/Quote.tsx',
        files,
      ),
    ).toBe("import { Textarea } from '../components/ui/textarea';\nimport Hero from './Hero';");
  });

  it('leaves imports that already match, and files it cannot find', () => {
    const source =
      "import { Textarea } from '../components/ui/textarea';\nimport Gone from './Gone';";
    expect(fixImportStyle(source, 'src/sections/Quote.tsx', files)).toBe(source);
  });
});

// BQ9: both benchmark runs' "Unterminated regular expression".
describe('fixUnclosedJsxExpressions', () => {
  it('closes a map or a condition that lost its brace before the closing tag', () => {
    const broken = `export default function Tabs({ tabs }: { tabs: string[] }) {
  return (
    <div>
      {tabs.map((tab) => (
        <button key={tab}>{tab}</button>
      ))
    </div>
  );
}
`;
    expect(fixUnclosedJsxExpressions(broken)).toBe(broken.replace('      ))\n', '      ))}\n'));
  });

  it('leaves balanced code alone', () => {
    const fine = `export default function P() {
  return (
    <p>
      (see below
      )
    </p>
  );
}
`;
    expect(fixUnclosedJsxExpressions(fine)).toBe(fine);
  });
});

describe('fixMissingFinalBrace', () => {
  it("closes a component that stops after its return, and nothing that isn't short a brace", () => {
    const body = `export default function About() {
  return (
    <section data-section-id="about">{'Leeds'}</section>
  );
`;
    expect(fixMissingFinalBrace(body)).toBe(`${body}}\n`);
    expect(fixMissingFinalBrace(`${body}}\n`)).toBe(`${body}}\n`);
    expect(fixMissingFinalBrace('export default memo(About);\n')).toBe(
      'export default memo(About);\n',
    );
  });
});

describe('fixApostropheStrings', () => {
  it('double-quotes a single-quoted string with an apostrophe in it, and leaves valid strings alone', () => {
    expect(fixApostropheStrings("    title: 'Cooked from Rosa's book',\n")).toBe(
      '    title: "Cooked from Rosa\'s book",\n',
    );
    expect(fixApostropheStrings(`  { q: 'Is it "fresh"?', a: 'It's made today' },`)).toBe(
      `  { q: 'Is it "fresh"?', a: 'It\\'s made today' },`,
    );
    const fine = [
      "  { title: 'One electrician', text: 'The person who quotes is the person who does it.' },",
      `  { title: 'Rosa', text: "Rosa's book" },`,
      "  text: 'Rosa\\'s book',",
      "import { Link } from '@orngpages/site-kit';",
      "        <p>We're open late</p>",
    ].join('\n');
    expect(fixApostropheStrings(fine)).toBe(fine);
  });
});

describe('fixHelperImports (BQ3.3)', () => {
  it("points shadcn/ui's helper packages at the kit, which exports the same names", () => {
    expect(
      fixHelperImports(
        'import { cva, type VariantProps } from \'class-variance-authority\';\nimport { Slot } from "@radix-ui/react-slot";',
      ),
    ).toBe(
      'import { cva, type VariantProps } from \'@orngpages/site-kit\';\nimport { Slot } from "@orngpages/site-kit";',
    );
  });
});

describe('fixCodeFence (EN5)', () => {
  it('unwraps a file sent inside a Markdown fence, and leaves other files alone', () => {
    expect(fixCodeFence('```tsx\nexport const a = <p>Hi</p>;\n```\n')).toBe(
      'export const a = <p>Hi</p>;\n',
    );
    expect(fixCodeFence('```\n.a { color: red; }\n```')).toBe('.a { color: red; }\n');
    const code = 'const doc = `\n```tsx\nx\n```\n`;\n';
    expect(fixCodeFence(code)).toBe(code);
  });

  it('runs on every changed script and stylesheet', () => {
    const files = new Map([
      ['src/sections/Hero.tsx', '```tsx\nexport default function Hero() {}\n```'],
    ]);
    expect(autofix(files, ['src/sections/Hero.tsx'])).toEqual(['src/sections/Hero.tsx']);
    expect(files.get('src/sections/Hero.tsx')).toBe('export default function Hero() {}\n');
  });
});

describe('fixReactImports (2026-11-11 eval: useState with no import)', () => {
  it('adds the missing hooks to the react import, or as one', () => {
    const bare =
      "export default function Form() {\n  const [date, setDate] = useState('');\n  useEffect(() => {}, []);\n  return null;\n}\n";
    expect(fixReactImports(bare)).toBe(`import { useState, useEffect } from 'react';\n${bare}`);
    const some =
      "import { useMemo } from 'react';\nconst a = useMemo(() => 1, []);\nconst [b] = useState<string>('');\n";
    expect(fixReactImports(some)).toBe(
      "import { useMemo, useState } from 'react';\nconst a = useMemo(() => 1, []);\nconst [b] = useState<string>('');\n",
    );
  });

  it('leaves names that are bound or namespaced alone', () => {
    for (const source of [
      "import { useState } from 'react';\nuseState(1);\n",
      "import React from 'react';\nReact.useState(1);\n",
      'function useState() {}\nuseState();\n',
      "import { useRecords } from '@orngpages/site-kit';\nuseRecords('books');\n",
    ]) {
      expect(fixReactImports(source)).toBe(source);
    }
  });
});

describe('fixAppPageRender through imports (AI-KEYS-PLAN AK3.7)', () => {
  const manifest = JSON.stringify({
    name: 'Pools',
    locale: 'en',
    pages: [{ path: '/', file: 'src/pages/Home.tsx', title: 'Home' }],
  });

  it('makes a page an app page when a section it imports uses useAI', () => {
    const files = new Map([
      ['site.json', manifest],
      [
        'src/pages/Home.tsx',
        "import PoolCheck from '../sections/PoolCheck';\nexport default () => <PoolCheck />;",
      ],
      [
        'src/sections/PoolCheck.tsx',
        "import { useAI } from '@orngpages/site-kit';\nexport default function P() { const ai = useAI('poolCheck'); return null; }",
      ],
    ]);
    const notes: string[] = [];
    expect(fixAppPageRender(files, ['src/sections/PoolCheck.tsx'], () => false, notes)).toEqual([
      'site.json',
    ]);
    expect(JSON.parse(files.get('site.json')!).pages[0].render).toBe('app');
  });

  it('follows the @/ alias and leaves pages without hooks alone', () => {
    const files = new Map([
      ['site.json', manifest],
      ['src/pages/Home.tsx', "import Hero from '@/sections/Hero';\nexport default () => <Hero />;"],
      ['src/sections/Hero.tsx', 'export default () => <h1>Hi</h1>;'],
    ]);
    expect(fixAppPageRender(files, ['src/sections/Hero.tsx'], () => false, [])).toEqual([]);
  });
});
